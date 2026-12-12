/**
 * Kiểm tra trạng thái đăng ký tài khoản theo từng nhóm Telegram:
 * - Ẩn nút "Đăng ký tài khoản" đối với nhân sự đã đăng ký.
 * - Ghi nhận thụ động thành viên trong nhóm & đối chiếu với số thành viên thực tế
 *   từ Telegram để báo cho Quản lý danh sách ai đã đăng ký / ai chưa đăng ký.
 */

const seenCache = new Map(); // key: `${groupId}:${userId}` -> timestamp ms
const SEEN_DEBOUNCE_MS = 10 * 60 * 1000;
const leftCache = new Map(); // key: `${groupId}:${userId}` -> timestamp ms
const LEFT_DEBOUNCE_MS = 30 * 1000;

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

export async function isUserRegisteredInGroup(pool, groupId, telegramUserId) {
    if (!pool || !groupId || !telegramUserId) return false;
    const tgId = String(telegramUserId).trim();
    const gId = String(groupId).trim();

    try {
        const res = await pool.query(
            `SELECT 1
             FROM employees e
             WHERE e.is_active = TRUE
               AND (
                   e.telegram_id = $2
                   OR $2 = ANY(string_to_array(replace(COALESCE(e.telegram_id, ''), ' ', ''), ','))
               )
             UNION ALL
             SELECT 1
             FROM public.group_sales_member_roles r
             WHERE r.telegram_group_id = $1
               AND r.telegram_id = $2
               AND r.role IN ('REPORTER', 'APPROVER', 'VIEWER')
             LIMIT 1`,
            [gId, tgId]
        );
        return res.rows.length > 0;
    } catch (err) {
        console.error('[RegistrationAudit] isUserRegisteredInGroup error:', err.message || err);
        return false;
    }
}

export async function recordSeenGroupMember(pool, groupId, user) {
    if (!pool || !groupId || !user || !user.id || user.is_bot) return;
    const gId = String(groupId).trim();
    const tgId = String(user.id).trim();
    const cacheKey = `${gId}:${tgId}`;
    const now = Date.now();
    if (seenCache.has(cacheKey) && (now - seenCache.get(cacheKey)) < SEEN_DEBOUNCE_MS) {
        return;
    }
    seenCache.set(cacheKey, now);

    const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.username || `User ${tgId}`;
    const username = user.username || '';

    try {
        await pool.query(
            `INSERT INTO telegram_group_seen_members (telegram_group_id, telegram_id, username, full_name, last_seen_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (telegram_group_id, telegram_id) DO UPDATE SET
                username = EXCLUDED.username,
                full_name = EXCLUDED.full_name,
                last_seen_at = NOW()`,
            [gId, tgId, username, fullName]
        );
    } catch (err) {
        if (err?.code !== '42P01') {
            console.warn('[RegistrationAudit] recordSeenGroupMember error:', err.message || err);
        }
    }
}

export async function buildGroupRegistrationAudit({ bot, pool, groupId, groupName = 'Nhóm làm việc' }) {
    const gId = String(groupId).trim();

    // 1. Lấy tổng số thành viên thực tế & danh sách admin từ Telegram
    let totalTelegramMembers = 0;
    let botCount = 1; // ít nhất có chính bot hiện tại
    const adminHumans = [];
    try {
        totalTelegramMembers = await bot.telegram.getChatMembersCount(gId);
    } catch (err) {
        console.warn('[RegistrationAudit] getChatMembersCount error:', err.message || err);
    }
    try {
        const admins = await bot.telegram.getChatAdministrators(gId);
        let foundBots = 0;
        for (const a of admins) {
            if (a.user?.is_bot) {
                foundBots += 1;
            } else if (a.user?.id) {
                adminHumans.push(a.user);
                await recordSeenGroupMember(pool, gId, a.user);
            }
        }
        if (foundBots > 0) botCount = foundBots;
    } catch (err) {
        console.warn('[RegistrationAudit] getChatAdministrators error:', err.message || err);
    }

    const totalHumanMembers = Math.max(0, totalTelegramMembers - botCount);

    // 2. Danh sách đã đăng ký trong nhóm (employees + employee_group_memberships)
    const regRes = await pool.query(
        `SELECT DISTINCT e.id, e.full_name, e.telegram_id, e.role, e.position
         FROM employees e
         LEFT JOIN employee_group_memberships m
             ON m.employee_id = e.id AND m.telegram_group_id = $1 AND m.status = 'ACTIVE'
         WHERE e.is_active = TRUE
           AND e.telegram_id IS NOT NULL
           AND TRIM(e.telegram_id) <> ''
           AND (e.telegram_group_id = $1 OR m.employee_id IS NOT NULL)
         ORDER BY e.full_name ASC`,
        [gId]
    );

    const registeredTgSet = new Set();
    const registered = [];
    for (const r of regRes.rows) {
        const tokens = String(r.telegram_id || '').replace(/\s+/g, '').split(',').filter(Boolean);
        for (const t of tokens) registeredTgSet.add(t);
        registered.push({
            id: r.id,
            fullName: r.full_name,
            role: r.role || r.position || '',
            telegramId: tokens[0] || ''
        });
    }

    // 3. Danh sách thành viên đã xuất hiện trong nhóm nhưng CHƯA đăng ký
    let seenRows = [];
    try {
        const seenRes = await pool.query(
            `SELECT telegram_id, username, full_name
             FROM telegram_group_seen_members
             WHERE telegram_group_id = $1
             ORDER BY full_name ASC`,
            [gId]
        );
        seenRows = seenRes.rows;
    } catch (_) {
        seenRows = [];
    }

    const unregisteredKnown = seenRows.filter(s => !registeredTgSet.has(String(s.telegram_id).trim()));
    const totalUnregistered = Math.max(unregisteredKnown.length, totalHumanMembers - registered.length);
    const silentUnregisteredCount = Math.max(0, totalUnregistered - unregisteredKnown.length);

    const lines = [
        `👥 <b>BÁO CÁO ĐĂNG KÝ TÀI KHOẢN</b>`,
        `🏢 Nhóm: <b>${escapeHtml(groupName)}</b>`,
        `📊 Tổng thành viên (trừ bot): <b>${totalHumanMembers}</b> người`,
        `✅ Đã đăng ký: <b>${registered.length}</b> | ⚠️ Chưa đăng ký: <b>${totalUnregistered}</b>`,
        ''
    ];

    if (registered.length > 0) {
        lines.push(`<b>✅ ĐÃ ĐĂNG KÝ (${registered.length}):</b>`);
        registered.forEach((r, idx) => {
            lines.push(`${idx + 1}. ${escapeHtml(r.fullName)}${r.role ? ` (${escapeHtml(r.role)})` : ''}`);
        });
    } else {
        lines.push('✅ <b>ĐÃ ĐĂNG KÝ (0):</b> <i>Chưa có ai đăng ký.</i>');
    }

    lines.push('');
    if (totalUnregistered === 0) {
        lines.push('🎉 <b>Tất cả thành viên trong nhóm đã đăng ký tài khoản đầy đủ!</b>');
    } else {
        lines.push(`<b>⚠️ CHƯA ĐĂNG KÝ (${totalUnregistered}):</b>`);
        unregisteredKnown.forEach((u, idx) => {
            const handle = u.username ? ` (@${escapeHtml(u.username)})` : '';
            lines.push(`${idx + 1}. <a href="tg://user?id=${escapeHtml(u.telegram_id)}">${escapeHtml(u.full_name)}</a>${handle}`);
        });
        if (silentUnregisteredCount > 0) {
            lines.push(`• <i>Và ${silentUnregisteredCount} thành viên khác chưa từng tương tác trong nhóm nên Telegram ẩn danh tính.</i>`);
        }
    }

    return {
        totalHumanMembers,
        registered,
        unregisteredKnown,
        totalUnregistered,
        silentUnregisteredCount,
        html: lines.join('\n')
    };
}

export async function getManagerTelegramIdsForGroup(pool, groupId) {
    const ids = new Set();
    const envAdmins = String(process.env.ADMIN_IDS || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    for (const id of envAdmins) ids.add(id);

    try {
        const res = await pool.query(
            `SELECT DISTINCT e.telegram_id
             FROM employees e
             LEFT JOIN employee_group_memberships m
                 ON m.employee_id = e.id AND m.telegram_group_id = $1 AND m.status = 'ACTIVE'
             WHERE e.is_active = TRUE
               AND (e.telegram_group_id = $1 OR m.employee_id IS NOT NULL)
               AND LOWER(COALESCE(e.role, '')) IN ('quản lý', 'quản lý kho', 'admin')`,
            [String(groupId)]
        );
        for (const r of res.rows) {
            const tokens = String(r.telegram_id || '').replace(/\s+/g, '').split(',').filter(Boolean);
            for (const t of tokens) ids.add(t);
        }
    } catch (err) {
        console.warn('[RegistrationAudit] getManagerTelegramIdsForGroup error:', err.message || err);
    }

    return Array.from(ids);
}

export async function notifyManagersRegistrationAudit({ bot, pool, groupId, groupName }) {
    // Đã tắt gửi tin nhắn riêng trực tiếp qua bot cho quản lý theo yêu cầu.
    const audit = await buildGroupRegistrationAudit({ bot, pool, groupId, groupName });
    return { audit, managerIds: [], sentCount: 0 };
}

/**
 * Xử lý khi thành viên bị xóa hoặc tự rời khỏi nhóm Telegram:
 * - Xóa khỏi danh sách thành viên chưa đăng ký (`telegram_group_seen_members`).
 * - Tự động vô hiệu hóa / đánh dấu rời nhóm để không bật bất kỳ cảnh báo hay thông báo nào nữa.
 * - Xóa toàn bộ warning chấm công (`tk_attendance_daily_status`), lịch tương lai (`tk_schedules`),
 *   và hủy đơn nghỉ chờ duyệt trong nhóm đó.
 * - Ghi thông báo trực tiếp về trang quản trị (`admin_member_events`), KHÔNG spam nhóm Telegram.
 */
export async function handleMemberLeftGroup({ pool, groupId, groupName = '', user }) {
    if (!pool || !groupId || !user || !user.id || user.is_bot) return null;

    const gId = String(groupId).trim();
    const tgId = String(user.id).trim();
    const cacheKey = `${gId}:${tgId}`;
    const now = Date.now();
    if (leftCache.has(cacheKey) && (now - leftCache.get(cacheKey)) < LEFT_DEBOUNCE_MS) {
        return null;
    }
    leftCache.set(cacheKey, now);
    seenCache.delete(cacheKey);

    const tgFullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.username || `User ${tgId}`;
    const username = user.username || '';

    // 1. Xóa khỏi bảng thành viên chưa đăng ký
    try {
        await pool.query(
            `DELETE FROM telegram_group_seen_members WHERE telegram_group_id = $1 AND telegram_id = $2`,
            [gId, tgId]
        );
    } catch (err) {
        if (err?.code !== '42P01') {
            console.warn('[MemberLeft] delete seen member error:', err.message || err);
        }
    }

    // 2. Lấy thông tin nhóm & nhân sự khớp telegram_id trong nhóm đó
    const groupRes = await pool.query(
        `SELECT id, group_name FROM telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
        [gId]
    );
    const groupUuid = groupRes.rows[0]?.id || null;
    const resolvedGroupName = groupName || groupRes.rows[0]?.group_name || `Nhóm ${gId}`;

    const empRes = await pool.query(
        `SELECT DISTINCT e.id, e.full_name, e.role, e.group_id, e.telegram_group_id
         FROM employees e
         LEFT JOIN employee_group_memberships m
           ON m.employee_id = e.id AND m.telegram_group_id = $1
         WHERE (
             e.telegram_id = $2
             OR $2 = ANY(string_to_array(replace(COALESCE(e.telegram_id, ''), ' ', ''), ','))
         )
         AND (
             e.telegram_group_id = $1
             OR ($3::uuid IS NOT NULL AND e.group_id = $3::uuid)
             OR m.employee_id IS NOT NULL
         )`,
        [gId, tgId, groupUuid]
    );

    const matchedEmployees = empRes.rows || [];
    const employeeIds = matchedEmployees.map(e => e.id);
    const primaryEmp = matchedEmployees[0] || null;
    const displayName = primaryEmp?.full_name || tgFullName;
    const displayRole = primaryEmp?.role || null;

    let clearedWarningsCount = 0;
    let clearedSchedulesCount = 0;

    // 3. Tắt toàn bộ cảnh báo & trạng thái hoạt động trong nhóm
    if (employeeIds.length > 0) {
        try {
            await pool.query(
                `UPDATE employee_group_memberships
                 SET status = 'PAUSED', updated_at = NOW()
                 WHERE telegram_group_id = $1 AND employee_id = ANY($2::uuid[])`,
                [gId, employeeIds]
            );
        } catch (err) {
            if (err?.code !== '42P01' && err?.code !== '42703') {
                console.warn('[MemberLeft] update membership error:', err.message || err);
            }
        }

        // Vô hiệu hóa bản ghi employee thuộc chính nhóm này để mọi cron tự động bỏ qua
        await pool.query(
            `UPDATE employees
             SET is_active = FALSE, is_exempt_checkin = TRUE
             WHERE id = ANY($1::uuid[])
               AND (telegram_group_id = $2 OR ($3::uuid IS NOT NULL AND group_id = $3::uuid))`,
            [employeeIds, gId, groupUuid]
        );

        // 4. Tự động xóa toàn bộ warning & lịch chờ trong nhóm
        if (groupUuid) {
            const warnDel = await pool.query(
                `DELETE FROM tk_attendance_daily_status
                 WHERE group_id = $1 AND user_id = ANY($2::uuid[])`,
                [groupUuid, employeeIds]
            );
            clearedWarningsCount = warnDel.rowCount || 0;

            const schedDel = await pool.query(
                `DELETE FROM tk_schedules
                 WHERE group_id = $1 AND user_id = ANY($2::uuid[]) AND date >= CURRENT_DATE`,
                [groupUuid, employeeIds]
            );
            clearedSchedulesCount = schedDel.rowCount || 0;

            await pool.query(
                `UPDATE tk_leave_requests
                 SET status = 'CANCELLED'
                 WHERE group_id = $1 AND user_id = ANY($2::uuid[]) AND status = 'PENDING'`,
                [groupUuid, employeeIds]
            );
        }
    }

    // 5. Gửi thông báo về trang quản trị (Web Admin)
    const handleSuffix = username ? ` (@${username})` : '';
    const summaryText = `Thành viên ${displayName}${handleSuffix} đã được xóa / rời khỏi nhóm "${resolvedGroupName}". Hệ thống đã tự động tắt cảnh báo và dọn ${clearedWarningsCount} warning, ${clearedSchedulesCount} lịch sắp tới.`;

    try {
        await pool.query(
            `INSERT INTO admin_member_events (
                event_type, telegram_group_id, group_name, telegram_id,
                employee_id, full_name, username, role,
                cleared_warnings_count, cleared_schedules_count, is_read, message
             )
             VALUES ('MEMBER_LEFT_GROUP', $1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, $10)`,
            [
                gId,
                resolvedGroupName,
                tgId,
                primaryEmp?.id || null,
                displayName,
                username || null,
                displayRole,
                clearedWarningsCount,
                clearedSchedulesCount,
                summaryText
            ]
        );
    } catch (err) {
        console.error('[MemberLeft] insert admin_member_events error:', err.message || err);
    }

    return {
        groupId: gId,
        groupName: resolvedGroupName,
        telegramId: tgId,
        displayName,
        clearedWarningsCount,
        clearedSchedulesCount
    };
}

/**
 * Quét định kỳ tất cả nhân sự đang active trong các nhóm Telegram:
 * Nếu Telegram API xác nhận trạng thái là 'left' hoặc 'kicked' (đã bị đá/rời nhóm),
 * tự động gọi handleMemberLeftGroup để vô hiệu hóa & dọn sạch warning/lịch.
 */
export async function reconcileLeftOrKickedMembers({ bot, pool }) {
    if (!bot?.telegram?.getChatMember || !pool) return { checked: 0, cleaned: [] };

    const res = await pool.query(
        `SELECT DISTINCT
                g.telegram_group_id,
                g.group_name,
                e.id AS employee_id,
                e.full_name,
                TRIM(e.telegram_id) AS telegram_id
         FROM employees e
         JOIN telegram_groups g ON g.id = e.group_id
         WHERE e.is_active = TRUE
           AND g.is_active = TRUE
           AND e.telegram_id IS NOT NULL
           AND TRIM(e.telegram_id) ~ '^[0-9]+$'
         ORDER BY g.group_name, e.full_name`
    );

    const cleaned = [];
    for (const row of res.rows) {
        try {
            const member = await bot.telegram.getChatMember(row.telegram_group_id, Number(row.telegram_id));
            const status = String(member?.status || '').toLowerCase();
            if (status === 'left' || status === 'kicked') {
                const result = await handleMemberLeftGroup({
                    pool,
                    groupId: row.telegram_group_id,
                    groupName: row.group_name,
                    user: {
                        id: Number(row.telegram_id),
                        first_name: row.full_name,
                        is_bot: false
                    }
                });
                if (result) {
                    cleaned.push({
                        groupName: row.group_name,
                        fullName: row.full_name,
                        telegramId: row.telegram_id,
                        status
                    });
                }
            }
        } catch (err) {
            // Bỏ qua lỗi mạng/quyền tạm thời (chỉ dọn khi Telegram xác nhận rõ left/kicked)
            const msg = String(err?.message || '').toLowerCase();
            if (msg.includes('user not found') || msg.includes('participant_id_invalid')) {
                const result = await handleMemberLeftGroup({
                    pool,
                    groupId: row.telegram_group_id,
                    groupName: row.group_name,
                    user: {
                        id: Number(row.telegram_id),
                        first_name: row.full_name,
                        is_bot: false
                    }
                });
                if (result) {
                    cleaned.push({
                        groupName: row.group_name,
                        fullName: row.full_name,
                        telegramId: row.telegram_id,
                        status: 'not_found'
                    });
                }
            }
        }
    }

    if (cleaned.length > 0) {
        console.log(`[MemberReconcile] Đã tự động dọn ${cleaned.length} nhân sự đã rời / bị đá khỏi nhóm:`, cleaned.map(c => `${c.fullName} (${c.groupName})`).join(', '));
    }
    return { checked: res.rows.length, cleaned };
}
