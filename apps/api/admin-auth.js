import crypto from 'node:crypto';
import {
    createAdminSessionToken,
    hashAdminPassword,
    hashAdminSessionToken,
    validateAdminPassword,
    verifyAdminPassword
} from '../../packages/shared/admin-auth-crypto.js';
import { createAdminAuthRepository } from '../../packages/database/admin-auth-repository.js';
import { WAREHOUSE_ACCOUNTANT_ROLE, RETAIL_MANAGER_ROLE } from './admin-account-policy.js';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const loginFailures = new Map();

function sessionHours() {
    const configured = Number(process.env.ADMIN_SESSION_HOURS || 168);
    return Number.isFinite(configured) ? Math.min(Math.max(configured, 1), 720) : 168;
}

function bearerToken(req) {
    const header = String(req.headers.authorization || '');
    const match = header.match(/^Bearer\s+([A-Za-z0-9_-]{40,})$/);
    return match?.[1] || null;
}

function loginKey(req, username) {
    return `${req.ip || req.socket?.remoteAddress || 'unknown'}:${String(username).toLocaleLowerCase('vi')}`;
}

function currentFailure(key) {
    const entry = loginFailures.get(key);
    if (!entry || entry.resetAt <= Date.now()) {
        loginFailures.delete(key);
        return null;
    }
    return entry;
}

function recordFailure(key) {
    const current = currentFailure(key);
    loginFailures.set(key, current
        ? { count: current.count + 1, resetAt: current.resetAt }
        : { count: 1, resetAt: Date.now() + LOGIN_WINDOW_MS });
}

export function createAdminAuth({ pool }) {
    const repository = createAdminAuthRepository({ pool });

    function registerLoginRoute(app) {
        app.post('/api/admin/login', async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            const username = String(req.body.username || '').trim().slice(0, 100);
            const password = String(req.body.password || '');
            const key = loginKey(req, username);
            const failures = currentFailure(key);
            if (failures?.count >= LOGIN_MAX_FAILURES) {
                const retrySeconds = Math.max(1, Math.ceil((failures.resetAt - Date.now()) / 1000));
                res.setHeader('Retry-After', String(retrySeconds));
                return res.status(429).json({ success: false, message: 'Đăng nhập bị tạm khóa. Vui lòng thử lại sau.' });
            }

            try {
                const admin = username
                    ? (typeof repository.findAdminByLoginIdentifier === 'function'
                        ? await repository.findAdminByLoginIdentifier(username)
                        : await repository.findActiveAdminByUsername(username))
                    : null;
                const verification = admin
                    ? await verifyAdminPassword(password, admin.password_hash)
                    : { valid: false, needsRehash: false };

                // Tài khoản mặc định cũ là thông tin công khai trong source; bắt buộc bootstrap lại.
                const insecureDefault = admin?.username === 'admin' && admin.password_hash === 'admin123';
                if (!admin || !verification.valid || insecureDefault) {
                    recordFailure(key);
                    return res.status(401).json({ success: false, message: 'Email / tên đăng nhập hoặc mật khẩu không chính xác.' });
                }

                if (admin.approval_status === 'PENDING') {
                    return res.status(403).json({
                        success: false,
                        message: 'Tài khoản đang chờ Super Admin duyệt và cấp quyền truy cập.'
                    });
                }
                if (admin.approval_status === 'REJECTED' || admin.is_active === false) {
                    return res.status(403).json({
                        success: false,
                        message: 'Tài khoản đã bị khóa hoặc từ chối duyệt. Vui lòng liên hệ Super Admin.'
                    });
                }

                if (verification.needsRehash) {
                    await repository.updatePasswordHash(admin.id, await hashAdminPassword(password));
                }

                const token = createAdminSessionToken();
                const expiresAt = new Date(Date.now() + sessionHours() * 60 * 60 * 1000);
                await repository.createSession({
                    adminId: admin.id,
                    tokenHash: hashAdminSessionToken(token),
                    expiresAt,
                    ipAddress: req.ip || req.socket?.remoteAddress,
                    userAgent: String(req.headers['user-agent'] || '').slice(0, 500)
                });
                await Promise.all([
                    repository.updateLastLogin(admin.id),
                    repository.deleteExpiredSessions()
                ]);
                loginFailures.delete(key);

                const assignedGroups = await repository.getAssignedGroupIds(admin.id, admin.role);
                return res.json({
                    success: true,
                    token,
                    expires_at: expiresAt.toISOString(),
                    user: {
                        id: admin.id,
                        username: admin.username,
                        email: admin.email || null,
                        full_name: admin.full_name || admin.username,
                        role: admin.role,
                        approval_status: admin.approval_status || 'APPROVED',
                        allowed_tabs: Array.isArray(admin.allowed_tabs) ? admin.allowed_tabs : null,
                        assigned_groups: assignedGroups
                    }
                });
            } catch (error) {
                console.error('[Admin Auth] Login failed:', error);
                return res.status(500).json({ success: false, message: 'Không thể đăng nhập vào lúc này.' });
            }
        });

        app.post('/api/admin/register', async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 150);
            const fullName = String(req.body?.full_name || '').trim().slice(0, 120);
            const password = String(req.body?.password || '');
            const note = String(req.body?.note || '').trim().slice(0, 300);

            const key = loginKey(req, `register:${email || 'anon'}`);
            const failures = currentFailure(key);
            if (failures?.count >= LOGIN_MAX_FAILURES) {
                return res.status(429).json({ success: false, message: 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.' });
            }

            if (!fullName || fullName.length < 2) {
                return res.status(400).json({ success: false, message: 'Vui lòng nhập họ và tên đầy đủ.' });
            }
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({ success: false, message: 'Địa chỉ email không hợp lệ.' });
            }
            const passwordCheck = validateAdminPassword(password, email);
            if (!passwordCheck.ok) {
                return res.status(400).json({ success: false, message: passwordCheck.message });
            }

            try {
                const existing = await pool.query(
                    `SELECT id, approval_status FROM admin_accounts
                     WHERE LOWER(username) = LOWER($1) OR LOWER(COALESCE(email, '')) = LOWER($1)
                     LIMIT 1`,
                    [email]
                );
                if (existing.rows.length > 0) {
                    recordFailure(key);
                    const st = existing.rows[0].approval_status;
                    return res.status(400).json({
                        success: false,
                        message: st === 'PENDING'
                            ? 'Email này đã đăng ký và đang chờ Super Admin duyệt.'
                            : 'Email này đã tồn tại trong hệ thống. Vui lòng đăng nhập.'
                    });
                }

                await pool.query(
                    `INSERT INTO admin_accounts
                        (username, email, password_hash, full_name, role, is_active, approval_status, allowed_tabs, registration_note)
                     VALUES ($1, $2, $3, $4, 'ADMIN', FALSE, 'PENDING', '{}'::text[], $5)`,
                    [email, email, await hashAdminPassword(password), fullName, note || null]
                );

                return res.status(201).json({
                    success: true,
                    message: 'Đăng ký thành công! Vui lòng chờ Super Admin duyệt và cấp quyền truy cập.'
                });
            } catch (error) {
                console.error('[Admin Auth] Register failed:', error);
                return res.status(500).json({ success: false, message: 'Không thể đăng ký tài khoản lúc này.' });
            }
        });

        function getGoogleAdminOAuthConfig() {
            const clientId = String(process.env.GOOGLE_ADMIN_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || '').trim();
            const clientSecret = String(process.env.GOOGLE_ADMIN_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim();
            return { clientId, clientSecret };
        }

        app.get('/api/admin/auth/google-config', (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            const { clientId } = getGoogleAdminOAuthConfig();
            return res.json({
                enabled: Boolean(clientId && clientId.endsWith('.apps.googleusercontent.com')),
                clientId: clientId && clientId.endsWith('.apps.googleusercontent.com') ? clientId : null
            });
        });

        function resolveGoogleCallbackUrl(req) {
            if (process.env.GOOGLE_ADMIN_REDIRECT_URI) {
                return String(process.env.GOOGLE_ADMIN_REDIRECT_URI).trim();
            }
            const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
            const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'manager.adsup.vn').split(',')[0].trim();
            return `${proto}://${host}/api/admin/auth/google/callback`;
        }

        async function completeGoogleUserAuth({ req, email, fullName }) {
            const existing = typeof repository.findAdminByLoginIdentifier === 'function'
                ? await repository.findAdminByLoginIdentifier(email)
                : await repository.findActiveAdminByUsername(email);

            if (!existing) {
                const randomSecret = crypto.randomBytes(24).toString('hex');
                await pool.query(
                    `INSERT INTO admin_accounts
                        (username, email, password_hash, full_name, role, is_active, approval_status, allowed_tabs, registration_note)
                     VALUES ($1, $2, $3, $4, 'ADMIN', FALSE, 'PENDING', '{}'::text[], $5)`,
                    [email, email, await hashAdminPassword(randomSecret), fullName, 'Đăng ký nhanh qua Google / Gmail trình duyệt']
                );
                return {
                    status: 201,
                    outcome: 'pending_new',
                    email,
                    message: `Đã tự động đăng ký bằng Gmail ${email}! Vui lòng chờ Super Admin duyệt và cấp quyền truy cập.`
                };
            }

            if (existing.approval_status === 'PENDING') {
                return {
                    status: 202,
                    outcome: 'pending',
                    email,
                    message: `Gmail ${email} đã đăng ký và đang chờ Super Admin duyệt & cấp quyền.`
                };
            }
            if (existing.approval_status === 'REJECTED' || existing.is_active === false) {
                return {
                    status: 403,
                    outcome: 'rejected',
                    email,
                    message: `Tài khoản ${email} đã bị khóa hoặc từ chối duyệt. Vui lòng liên hệ Super Admin.`
                };
            }

            const token = createAdminSessionToken();
            const expiresAt = new Date(Date.now() + sessionHours() * 60 * 60 * 1000);
            await repository.createSession({
                adminId: existing.id,
                tokenHash: hashAdminSessionToken(token),
                expiresAt,
                ipAddress: req.ip || req.socket?.remoteAddress,
                userAgent: String(req.headers['user-agent'] || '').slice(0, 500)
            });
            await Promise.all([
                repository.updateLastLogin(existing.id),
                repository.deleteExpiredSessions()
            ]);

            const assignedGroups = await repository.getAssignedGroupIds(existing.id, existing.role);
            return {
                status: 200,
                outcome: 'approved',
                token,
                expires_at: expiresAt.toISOString(),
                user: {
                    id: existing.id,
                    username: existing.username,
                    email: existing.email || email,
                    full_name: existing.full_name || fullName,
                    role: existing.role,
                    approval_status: existing.approval_status || 'APPROVED',
                    allowed_tabs: Array.isArray(existing.allowed_tabs) ? existing.allowed_tabs : null,
                    assigned_groups: assignedGroups
                }
            };
        }

        app.get('/api/admin/auth/google/start', (req, res) => {
            const { clientId } = getGoogleAdminOAuthConfig();
            if (!clientId) {
                return res.redirect('/?google_error=Ch%C6%B0a%20c%E1%BA%A5u%20h%C3%ACnh%20Google%20OAuth');
            }
            const redirectUri = resolveGoogleCallbackUrl(req);
            const params = new URLSearchParams({
                client_id: clientId,
                redirect_uri: redirectUri,
                response_type: 'code',
                scope: 'openid email profile',
                prompt: 'select_account',
                access_type: 'online'
            });
            return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
        });

        app.get('/api/admin/auth/google/callback', async (req, res) => {
            const { clientId, clientSecret } = getGoogleAdminOAuthConfig();
            const code = String(req.query.code || '').trim();
            const oauthError = String(req.query.error || '').trim();
            if (oauthError) {
                return res.redirect(`/?google_error=${encodeURIComponent(`Đăng nhập Google bị hủy (${oauthError}).`)}`);
            }
            if (!code || !clientId || !clientSecret) {
                return res.redirect(`/?google_error=${encodeURIComponent('Thiếu mã xác thực Google OAuth.')}`);
            }

            try {
                const redirectUri = resolveGoogleCallbackUrl(req);
                const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: new URLSearchParams({
                        code,
                        client_id: clientId,
                        client_secret: clientSecret,
                        redirect_uri: redirectUri,
                        grant_type: 'authorization_code'
                    }).toString()
                });
                const tokenJson = await tokenRes.json();
                if (!tokenRes.ok || !tokenJson.access_token) {
                    const errDesc = tokenJson.error_description || tokenJson.error || 'Không đổi được mã Google OAuth';
                    return res.redirect(`/?google_error=${encodeURIComponent(errDesc)}`);
                }

                const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                    headers: { Authorization: `Bearer ${tokenJson.access_token}` }
                });
                const profile = await userRes.json();
                const email = String(profile.email || '').trim().toLowerCase();
                if (!email || !profile.email_verified) {
                    return res.redirect(`/?google_error=${encodeURIComponent('Email Google chưa được xác minh.')}`);
                }
                const fullName = String(profile.name || email.split('@')[0]).trim().slice(0, 120);

                const result = await completeGoogleUserAuth({ req, email, fullName });
                if (result.outcome === 'approved') {
                    const qs = new URLSearchParams({
                        google_token: result.token,
                        google_expires: result.expires_at
                    });
                    return res.redirect(`/dashboard?${qs.toString()}`);
                }
                const qs = new URLSearchParams({
                    google_status: result.outcome,
                    google_msg: result.message
                });
                return res.redirect(`/?${qs.toString()}`);
            } catch (error) {
                console.error('[Admin Auth] Google OAuth callback failed:', error);
                return res.redirect(`/?google_error=${encodeURIComponent('Lỗi xác thực Google. Vui lòng thử lại.')}`);
            }
        });

        app.post('/api/admin/auth/google', async (req, res) => {
            res.setHeader('Cache-Control', 'no-store');
            const { clientId } = getGoogleAdminOAuthConfig();
            if (!clientId) {
                return res.status(503).json({ success: false, message: 'Chưa cấu hình Google Sign-In trên máy chủ.' });
            }
            const credential = String(req.body?.credential || '').trim();
            if (!credential) {
                return res.status(400).json({ success: false, message: 'Thiếu mã xác thực Google.' });
            }

            try {
                const verifyRes = await fetch(
                    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
                );
                if (!verifyRes.ok) {
                    return res.status(401).json({ success: false, message: 'Phiên Google không hợp lệ hoặc đã hết hạn.' });
                }
                const payload = await verifyRes.json();
                if (payload.aud !== clientId) {
                    return res.status(401).json({ success: false, message: 'Mã Google Client ID không khớp.' });
                }
                const email = String(payload.email || '').trim().toLowerCase();
                if (!email || String(payload.email_verified) !== 'true') {
                    return res.status(401).json({ success: false, message: 'Email Google chưa được xác minh.' });
                }
                const fullName = String(payload.name || email.split('@')[0]).trim().slice(0, 120);

                const result = await completeGoogleUserAuth({ req, email, fullName });
                if (result.outcome === 'approved') {
                    return res.json({
                        success: true,
                        token: result.token,
                        expires_at: result.expires_at,
                        user: result.user
                    });
                }
                return res.status(result.status).json({
                    success: false,
                    pending: result.outcome === 'pending' || result.outcome === 'pending_new',
                    registered: result.outcome === 'pending_new',
                    email: result.email,
                    message: result.message
                });
            } catch (error) {
                console.error('[Admin Auth] Google sign-in failed:', error);
                return res.status(500).json({ success: false, message: 'Không thể xác thực Google lúc này.' });
            }
        });
    }

    async function authenticateAdmin(req, res, next) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        const token = bearerToken(req);
        if (!token) return res.status(401).json({ success: false, message: 'Phiên Admin không hợp lệ.' });

        try {
            const session = await repository.findSession(hashAdminSessionToken(token));
            if (!session) return res.status(401).json({ success: false, message: 'Phiên Admin đã hết hạn hoặc bị thu hồi.' });
            const allowedGroupIds = await repository.getAssignedGroupIds(session.id, session.role);
            req.admin = {
                id: String(session.id),
                sessionId: session.session_id,
                username: session.username,
                email: session.email || null,
                fullName: session.full_name,
                role: session.role,
                approvalStatus: session.approval_status || 'APPROVED',
                allowedTabs: Array.isArray(session.allowed_tabs) ? session.allowed_tabs : null,
                isSuperAdmin: session.role === 'SUPER_ADMIN',
                isWarehouseAccountant: session.role === WAREHOUSE_ACCOUNTANT_ROLE,
                isRetailManager: session.role === RETAIL_MANAGER_ROLE,
                allowedGroupIds: allowedGroupIds.map(String),
                tokenHash: hashAdminSessionToken(token)
            };
            await repository.touchSession(session.session_id);
            return next();
        } catch (error) {
            console.error('[Admin Auth] Session validation failed:', error);
            return res.status(500).json({ success: false, message: 'Không thể xác thực phiên Admin.' });
        }
    }

    function requireSuperAdmin(req, res, next) {
        if (!req.admin?.isSuperAdmin) {
            return res.status(403).json({ success: false, message: 'Chỉ Super Admin được thực hiện thao tác này.' });
        }
        return next();
    }

    function denyWarehouseAccount(res) {
        return res.status(403).json({
            success: false,
            message: 'Tài khoản Kế toán kho chỉ được sử dụng chức năng Quản lý kho.'
        });
    }

    function denyRetailManagerAccount(res) {
        return res.status(403).json({
            success: false,
            message: 'Tài khoản Quản lý thị trường chỉ được sử dụng chức năng Check-in thị trường.'
        });
    }

    function restrictWarehouseAccountToWarehouse(req, res, next) {
        if (req.admin?.approvalStatus && req.admin.approvalStatus !== 'APPROVED') {
            return res.status(403).json({
                success: false,
                message: 'Tài khoản đang chờ Super Admin duyệt và chưa có quyền truy cập.'
            });
        }
        if (req.admin?.role === WAREHOUSE_ACCOUNTANT_ROLE) {
            const pathname = String(req.originalUrl || req.url || '').split('?')[0];
            const allowed = pathname === '/api/admin/session'
                || pathname === '/api/admin/logout'
                || pathname.startsWith('/api/admin/warehouse/')
                || pathname.startsWith('/api/admin/accounting/pricing')
                || pathname === '/api/admin/accounting/overview'
                || pathname === '/api/admin/dashboard/group-overview';
            return allowed ? next() : denyWarehouseAccount(res);
        }
        if (req.admin?.role === RETAIL_MANAGER_ROLE) {
            const pathname = String(req.originalUrl || req.url || '').split('?')[0];
            const allowed = pathname === '/api/admin/session'
                || pathname === '/api/admin/logout'
                || pathname.startsWith('/api/admin/retail/');
            return allowed ? next() : denyRetailManagerAccount(res);
        }
        if (!req.admin?.isSuperAdmin && Array.isArray(req.admin?.allowedTabs)) {
            const tabs = new Set(req.admin.allowedTabs);
            const pathname = String(req.originalUrl || req.url || '').split('?')[0];
            if (pathname === '/api/admin/session' || pathname === '/api/admin/logout') return next();
            if (tabs.size === 0) {
                return res.status(403).json({
                    success: false,
                    message: 'Tài khoản chưa được cấp quyền truy cập danh mục nào. Vui lòng liên hệ Super Admin.'
                });
            }
            const tabGuards = [
                { prefix: '/api/admin/accounting/pricing', needAny: ['accounting', 'warehouse-pricing'] },
                { prefix: '/api/admin/accounting/overview', needAny: ['accounting', 'warehouse-pricing'] },
                { prefix: '/api/admin/accounting', needAny: ['accounting'] },
                { prefix: '/api/admin/warehouse', needAny: ['warehouse', 'warehouse-report', 'warehouse-config'] },
                { prefix: '/api/admin/branch-report', needAny: ['branch-report', 'accounting'] },
                { prefix: '/api/admin/telesale', needAny: ['telesale', 'accounting'] },
                { prefix: '/api/admin/retail', needAny: ['retail'] },
                { prefix: '/api/admin/penalties', needAny: ['penalties', 'accounting'] },
                { prefix: '/api/admin/leave-requests', needAny: ['leave', 'dashboard'] },
                { prefix: '/api/admin/holidays', needAny: ['holidays'] },
                { prefix: '/api/admin/schedules', needAny: ['schedules'] },
                { prefix: '/api/admin/checkins', needAny: ['checkins', 'dashboard'] },
                { prefix: '/api/admin/employees', needAny: ['staff', 'dashboard', 'checkins'] },
                { prefix: '/api/admin/accounts', needAny: [] }
            ];
            for (const rule of tabGuards) {
                if (pathname.startsWith(rule.prefix)) {
                    const ok = rule.needAny.some(t => tabs.has(t));
                    if (!ok) {
                        return res.status(403).json({
                            success: false,
                            message: 'Bạn không được cấp quyền truy cập danh mục này.'
                        });
                    }
                    break;
                }
            }
        }
        return next();
    }

    function restrictWarehouseAccountGroupAccess(req, res, next) {
        if (req.admin?.role === WAREHOUSE_ACCOUNTANT_ROLE && req.method !== 'GET') {
            return denyWarehouseAccount(res);
        }
        if (req.admin?.role === RETAIL_MANAGER_ROLE && req.method !== 'GET') {
            return denyRetailManagerAccount(res);
        }
        return next();
    }

    function requireGeneralAdmin(req, res, next) {
        if (req.admin?.role === WAREHOUSE_ACCOUNTANT_ROLE) return denyWarehouseAccount(res);
        if (req.admin?.role === RETAIL_MANAGER_ROLE) return denyRetailManagerAccount(res);
        return next();
    }

    function registerSessionRoutes(app) {
        app.get('/api/admin/session', (req, res) => res.json({
            success: true,
            user: {
                id: req.admin.id,
                username: req.admin.username,
                email: req.admin.email || null,
                full_name: req.admin.fullName || req.admin.username,
                role: req.admin.role,
                approval_status: req.admin.approvalStatus || 'APPROVED',
                allowed_tabs: Array.isArray(req.admin.allowedTabs) ? req.admin.allowedTabs : null,
                assigned_groups: req.admin.allowedGroupIds
            }
        }));

        app.post('/api/admin/logout', async (req, res) => {
            await repository.revokeSession(req.admin.tokenHash);
            res.json({ success: true });
        });
    }

    async function getAdminAuthContext(req) {
        return {
            isSuperAdmin: req.admin.isSuperAdmin,
            allowedGroupIds: req.admin.allowedGroupIds
        };
    }

    return {
        repository,
        registerLoginRoute,
        authenticateAdmin,
        requireSuperAdmin,
        requireGeneralAdmin,
        restrictWarehouseAccountToWarehouse,
        restrictWarehouseAccountGroupAccess,
        registerSessionRoutes,
        getAdminAuthContext
    };
}
