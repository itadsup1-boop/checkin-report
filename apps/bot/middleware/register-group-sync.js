export function registerGroupSyncMiddleware({ bot, pool }) {
    async function deactivateRemovedMember(groupId, telegramId) {
        const tgId = String(telegramId || '').trim();
        if (!groupId || !tgId) return;
        await pool.query(
            'DELETE FROM public.telegram_group_seen_members WHERE telegram_group_id = $1 AND telegram_id = $2',
            [groupId, tgId]
        ).catch(() => {});
        await pool.query(
            'DELETE FROM public.group_sales_member_roles WHERE telegram_group_id = $1 AND telegram_id = $2',
            [groupId, tgId]
        ).catch(() => {});
        await pool.query(
            `UPDATE public.employees
             SET need_report = false,
                 is_active = CASE WHEN telegram_group_id = $1 THEN false ELSE is_active END
             WHERE telegram_id = $2 AND (telegram_group_id = $1 OR group_id = (SELECT id FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1))`,
            [groupId, tgId]
        ).catch(() => {});
        await pool.query(
            `DELETE FROM public.employee_kpi_groups
             WHERE telegram_group_id = $1
               AND employee_id IN (SELECT id FROM public.employees WHERE telegram_id = $2)`,
            [groupId, tgId]
        ).catch(() => {});
    }

    // Tự động đồng bộ nhóm + ghi nhận nick mới + tự động tắt báo cáo/tác vụ khi thành viên rời hoặc bị xóa khỏi nhóm
    bot.use(async (ctx, next) => {
        if (ctx.chat && ['group', 'supergroup'].includes(ctx.chat.type)) {
            const groupId = ctx.chat.id.toString();
            const groupName = ctx.chat.title || `Group ${groupId}`;

            // 1. Thành viên tự rời hoặc bị xóa khỏi nhóm -> tự động tắt báo cáo & gỡ khỏi nhóm
            const leftUser = ctx.message?.left_chat_member;
            if (leftUser && !leftUser.is_bot) {
                deactivateRemovedMember(groupId, leftUser.id).catch(() => {});
            }
            const cmUpdate = ctx.update?.chat_member;
            if (cmUpdate?.new_chat_member?.user && !cmUpdate.new_chat_member.user.is_bot) {
                const st = cmUpdate.new_chat_member.status;
                if (st === 'left' || st === 'kicked') {
                    deactivateRemovedMember(groupId, cmUpdate.new_chat_member.user.id).catch(() => {});
                }
            }

            // 2. Thành viên tương tác hoặc mới tham gia nhóm -> ghi nhận vào hàng chờ phân quyền
            const usersToTrack = [];
            if (ctx.from && !ctx.from.is_bot && (!leftUser || leftUser.id !== ctx.from.id)) {
                usersToTrack.push(ctx.from);
            }
            const joined = ctx.message?.new_chat_members || [];
            for (const m of joined) {
                if (m && !m.is_bot) usersToTrack.push(m);
            }

            pool.query(
                `INSERT INTO telegram_groups (telegram_group_id, group_name, is_active, is_deleted)
                 VALUES ($1, $2, true, false)
                 ON CONFLICT (telegram_group_id) DO UPDATE SET group_name = EXCLUDED.group_name, is_active = true, is_deleted = false
                 RETURNING id, bot_role`,
                [groupId, groupName]
            ).then(async (grpRes) => {
                await pool.query(
                    `INSERT INTO group_settings (telegram_group_id) VALUES ($1) ON CONFLICT (telegram_group_id) DO NOTHING`,
                    [groupId]
                );
                const grp = grpRes.rows[0];
                for (const u of usersToTrack) {
                    const tgId = String(u.id);
                    const username = u.username || '';
                    const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || username || `TV ${tgId.slice(-4)}`;

                    await pool.query(
                        `INSERT INTO public.telegram_group_seen_members (telegram_group_id, telegram_id, username, full_name, first_seen_at, last_seen_at)
                         VALUES ($1, $2, $3, $4, NOW(), NOW())
                         ON CONFLICT (telegram_group_id, telegram_id)
                         DO UPDATE SET username = EXCLUDED.username, full_name = EXCLUDED.full_name, last_seen_at = NOW()`,
                        [groupId, tgId, username, fullName]
                    ).catch(() => {});

                    if (grp) {
                        await pool.query(
                            `INSERT INTO public.group_sales_member_roles
                             (telegram_group_id, telegram_id, username, full_name, display_name, position, role, updated_at)
                             VALUES ($1, $2, $3, $4, $4, 'Nhân viên', 'PENDING', NOW())
                             ON CONFLICT (telegram_group_id, telegram_id) DO NOTHING`,
                            [groupId, tgId, username, fullName]
                        ).catch(() => {});
                    }
                }
            }).catch(err => {
                console.error('[Auto Sync Group Middleware Error]', err.message);
            });
        }
        return next();
    });
}
