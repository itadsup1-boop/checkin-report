import { hashAdminPassword, validateAdminPassword } from '../../../packages/shared/admin-auth-crypto.js';
import { isValidAdminRole, validateAssignedGroupsForRole } from '../admin-account-policy.js';

export function registerAdminAccountRoutes({ app, pool, adminAuth }) {
    app.get('/api/admin/accounts', adminAuth.requireSuperAdmin, async (req, res) => {
        try {
            const adminsRes = await pool.query(`
                SELECT a.id, a.username, a.email, a.full_name, a.role, a.is_active,
                       COALESCE(a.approval_status, 'APPROVED') AS approval_status,
                       a.allowed_tabs, a.registration_note, a.created_at,
                       COALESCE(ARRAY_AGG(m.telegram_group_id) FILTER (WHERE m.telegram_group_id IS NOT NULL), '{}') as assigned_groups
                FROM admin_accounts a
                LEFT JOIN admin_group_mappings m ON a.id = m.admin_id
                GROUP BY a.id
                ORDER BY
                    CASE COALESCE(a.approval_status, 'APPROVED') WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END ASC,
                    a.created_at DESC
            `);
            res.json(adminsRes.rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
    
    app.post('/api/admin/accounts', adminAuth.requireSuperAdmin, async (req, res) => {
        try {
            const { username, email, password, full_name, role, assigned_groups, allowed_tabs } = req.body;
            const loginId = String(username || email || '').trim();
            const normalizedEmail = String(email || (loginId.includes('@') ? loginId : '')).trim().toLowerCase() || null;
            if (!loginId || !password) {
                return res.status(400).json({ success: false, message: 'Email / tên đăng nhập và mật khẩu là bắt buộc' });
            }
            if (!/^[a-zA-Z0-9._@+-]{3,120}$/.test(loginId)) {
                return res.status(400).json({ success: false, message: 'Email / tên đăng nhập không hợp lệ.' });
            }
            const normalizedRole = role || 'ADMIN';
            if (!isValidAdminRole(normalizedRole)) {
                return res.status(400).json({ success: false, message: 'Vai trò Admin không hợp lệ.' });
            }
            const passwordCheck = validateAdminPassword(password, loginId);
            if (!passwordCheck.ok) {
                return res.status(400).json({ success: false, message: passwordCheck.message });
            }
            const validatedGroups = await validateAssignedGroupsForRole({
                pool,
                role: normalizedRole,
                assignedGroups: assigned_groups
            });
            const normalizedTabs = normalizedRole === 'SUPER_ADMIN'
                ? null
                : (Array.isArray(allowed_tabs) ? allowed_tabs.map(String).filter(Boolean) : null);
    
            const existing = await pool.query(
                `SELECT id FROM admin_accounts
                 WHERE LOWER(username) = LOWER($1) OR ($2::text IS NOT NULL AND LOWER(COALESCE(email, '')) = LOWER($2))`,
                [loginId, normalizedEmail]
            );
            if (existing.rows.length > 0) {
                return res.status(400).json({ success: false, message: 'Email hoặc tên đăng nhập đã tồn tại' });
            }
    
            const newAdmin = await pool.query(
                `INSERT INTO admin_accounts (username, email, password_hash, full_name, role, is_active, approval_status, allowed_tabs)
                 VALUES ($1, $2, $3, $4, $5, TRUE, 'APPROVED', $6)
                 RETURNING id, username, email, full_name, role, is_active, approval_status, allowed_tabs, created_at`,
                [loginId, normalizedEmail, await hashAdminPassword(password), full_name || loginId, normalizedRole, normalizedTabs]
            );
    
            const adminId = newAdmin.rows[0].id;
            const hasWhTab = Array.isArray(normalizedTabs) && normalizedTabs.some(t => ['warehouse', 'warehouse-report', 'warehouse-config', 'warehouse-pricing'].includes(t));
            let groupsToAssign = [...validatedGroups];
            if (hasWhTab && groupsToAssign.length === 0) {
                const whRes = await pool.query(`SELECT telegram_group_id FROM telegram_groups WHERE bot_role = 'warehouse' AND COALESCE(is_deleted, false) = false`);
                groupsToAssign = whRes.rows.map(r => r.telegram_group_id);
            }
            if (groupsToAssign.length > 0) {
                for (const gId of groupsToAssign) {
                    await pool.query(
                        `INSERT INTO admin_group_mappings (admin_id, telegram_group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                        [adminId, gId]
                    );
                }
            }
    
            res.json({ success: true, data: newAdmin.rows[0] });
        } catch (error) {
            res.status(error.status || 500).json({ success: false, message: error.message });
        }
    });
    
    app.put('/api/admin/accounts/:id', adminAuth.requireSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { email, password, full_name, role, is_active, approval_status, allowed_tabs, assigned_groups } = req.body;
            const normalizedRole = role || 'ADMIN';
            const normalizedApproval = ['PENDING', 'APPROVED', 'REJECTED'].includes(String(approval_status || '').toUpperCase())
                ? String(approval_status).toUpperCase()
                : 'APPROVED';
            const effectiveActive = normalizedApproval === 'APPROVED' ? (is_active ?? true) : false;
            const normalizedEmail = email !== undefined ? (String(email || '').trim().toLowerCase() || null) : undefined;
            const normalizedTabs = normalizedRole === 'SUPER_ADMIN'
                ? null
                : (Array.isArray(allowed_tabs) ? allowed_tabs.map(String).filter(Boolean) : null);
    
            if (!isValidAdminRole(normalizedRole)) {
                return res.status(400).json({ success: false, message: 'Vai trò Admin không hợp lệ.' });
            }
            const currentResult = await pool.query('SELECT id, username, email, role, is_active FROM admin_accounts WHERE id = $1', [id]);
            const current = currentResult.rows[0];
            if (!current) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản Admin.' });
            const validatedGroups = normalizedApproval === 'APPROVED'
                ? await validateAssignedGroupsForRole({
                    pool,
                    role: normalizedRole,
                    assignedGroups: assigned_groups
                })
                : [];
            if (current.role === 'SUPER_ADMIN' && (normalizedRole !== 'SUPER_ADMIN' || effectiveActive === false)) {
                const count = await pool.query(
                    `SELECT COUNT(*)::int AS total FROM admin_accounts
                     WHERE role = 'SUPER_ADMIN' AND is_active = TRUE AND id <> $1`,
                    [id]
                );
                if (count.rows[0].total === 0) {
                    return res.status(400).json({ success: false, message: 'Không thể vô hiệu hóa Super Admin cuối cùng.' });
                }
            }
            const nextEmail = normalizedEmail !== undefined ? normalizedEmail : current.email;
            if (nextEmail && nextEmail !== current.email) {
                const dupEmail = await pool.query(
                    `SELECT id FROM admin_accounts
                     WHERE id <> $1 AND (LOWER(COALESCE(email, '')) = LOWER($2) OR LOWER(username) = LOWER($2))
                     LIMIT 1`,
                    [id, nextEmail]
                );
                if (dupEmail.rows.length > 0) {
                    return res.status(400).json({ success: false, message: 'Email này đã được dùng bởi tài khoản khác.' });
                }
            }
    
            if (password && password.trim() !== '') {
                const passwordCheck = validateAdminPassword(password, current.username);
                if (!passwordCheck.ok) {
                    return res.status(400).json({ success: false, message: passwordCheck.message });
                }
                await pool.query(
                    `UPDATE admin_accounts
                     SET password_hash = $1, password_changed_at = NOW(),
                         full_name = $2, role = $3, is_active = $4,
                         email = $5, approval_status = $6, allowed_tabs = $7
                     WHERE id = $8`,
                    [await hashAdminPassword(password), full_name, normalizedRole, effectiveActive, nextEmail, normalizedApproval, normalizedTabs, id]
                );
            } else {
                await pool.query(
                    `UPDATE admin_accounts
                     SET full_name = $1, role = $2, is_active = $3,
                         email = $4, approval_status = $5, allowed_tabs = $6
                     WHERE id = $7`,
                    [full_name, normalizedRole, effectiveActive, nextEmail, normalizedApproval, normalizedTabs, id]
                );
            }
    
            // Re-map assigned groups (tự động gắn nhóm Kho nếu đã cấp quyền tab Kho vận mà chưa tick nhóm)
            await pool.query(`DELETE FROM admin_group_mappings WHERE admin_id = $1`, [id]);
            const hasWhTab = Array.isArray(normalizedTabs) && normalizedTabs.some(t => ['warehouse', 'warehouse-report', 'warehouse-config', 'warehouse-pricing'].includes(t));
            let groupsToAssign = [...validatedGroups];
            if (normalizedApproval === 'APPROVED' && hasWhTab && groupsToAssign.length === 0) {
                const whRes = await pool.query(`SELECT telegram_group_id FROM telegram_groups WHERE bot_role = 'warehouse' AND COALESCE(is_deleted, false) = false`);
                groupsToAssign = whRes.rows.map(r => r.telegram_group_id);
            }
            if (groupsToAssign.length > 0) {
                for (const gId of groupsToAssign) {
                    await pool.query(
                        `INSERT INTO admin_group_mappings (admin_id, telegram_group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                        [id, gId]
                    );
                }
            }
    
            await adminAuth.repository.revokeAdminSessions(id);
    
            res.json({ success: true });
        } catch (error) {
            res.status(error.status || 500).json({ success: false, message: error.message });
        }
    });
    
    app.delete('/api/admin/accounts/:id', adminAuth.requireSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            if (String(id) === String(req.admin.id)) {
                return res.status(400).json({ success: false, message: 'Không thể tự xóa tài khoản đang đăng nhập.' });
            }
            const adminCheck = await pool.query('SELECT username, role, is_active FROM admin_accounts WHERE id = $1', [id]);
            if (!adminCheck.rows[0]) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản Admin.' });
            if (adminCheck.rows[0].role === 'SUPER_ADMIN' && adminCheck.rows[0].is_active) {
                const count = await pool.query(
                    `SELECT COUNT(*)::int AS total FROM admin_accounts
                     WHERE role = 'SUPER_ADMIN' AND is_active = TRUE AND id <> $1`,
                    [id]
                );
                if (count.rows[0].total === 0) {
                    return res.status(400).json({ success: false, message: 'Không thể xóa Super Admin cuối cùng.' });
                }
            }
            await pool.query('DELETE FROM admin_accounts WHERE id = $1', [id]);
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
}
