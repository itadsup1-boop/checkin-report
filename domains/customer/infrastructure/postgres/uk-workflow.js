// Chỉ sao chép vai trò, quy tắc và mẫu trống. Không sao chép tài khoản, Drive, Sheet hoặc hồ sơ.
const source = {
    reception: '-4904191229', handover: '-5277999287', profile: '-1002019033581',
    approval: '-1002204365419', sales: '-5415333881', tour: '-4815602983',
    warehouse: '-1002251518652', schedule: '-1002148193072', attendance: '-1002224124601'
};
const fixed = {
    tour: '-1002228375063', warehouse: '-1002226331591', schedule: '-4807311025', attendance: '-4233999474'
};
export const required = ['reception', 'handover', 'profile', 'approval', 'sales'];

export async function configureUK(db, ids) {
    const targets = { ...fixed };
    for (const key of required) if (ids[key]) targets[key] = ids[key];
    const missing = required.filter(key => !targets[key]);
    if (missing.length && missing.length !== required.length) throw Error('Thiếu ID UK: ' + missing.join(', '));
    const all = [...Object.values(source), ...Object.values(targets)];
    if (new Set(all).size !== all.length) throw Error('Trùng ID hoặc nhầm nhóm Meditech');
    const { rows } = await db.query(`SELECT id, telegram_group_id, group_name, bot_role, sync_routing, approval_settings
        FROM public.telegram_groups WHERE telegram_group_id = ANY($1::text[]) AND is_active AND NOT is_deleted
        ORDER BY telegram_group_id FOR UPDATE`, [all]);
    const groups = new Map(rows.map(g => [g.telegram_group_id, g]));
    for (const id of all) if (!groups.has(id)) throw Error('Nhóm chưa hoạt động: ' + id);
    const routing = { enabled: true, uk_workflow: true };
    const template = groups.get(source.reception).sync_routing;
    for (const key of [...required, 'tour', 'warehouse']) {
        if (template[key + '_group_id'] !== source[key]) throw Error('Cấu hình Meditech đã đổi: ' + key);
        routing[key + '_group_id'] = targets[key];
        if (key !== 'reception') routing['auto_sync_' + key] = template['auto_sync_' + key] !== false;
    }
    for (const [key, id] of Object.entries(targets)) {
        const dst = groups.get(id);
        const src = groups.get(source[key]);
        if (!/\bUK\b/i.test(dst.group_name)) throw Error('Cần tên nhóm có chữ UK: ' + id);
        if (fixed[key] && dst.bot_role !== src.bot_role) throw Error('Sai vai trò UK: ' + key);
        if (key === 'schedule') {
            await db.query(`UPDATE public.telegram_groups SET sync_routing = COALESCE(sync_routing,'{}') ||
                '{"schedule_only":true}'::jsonb WHERE id = $1 AND sync_routing->>'schedule_only' IS DISTINCT FROM 'true'`, [dst.id]);
        }
        if (fixed[key]) continue;
        const old = dst.sync_routing || {};
        if (Object.keys(old).length && (!old.uk_workflow || Object.keys(routing).some(k => old[k] !== routing[k]))) {
            throw Error('Cần kiểm tra cấu hình hiện tại: ' + key);
        }
        if (!old.uk_workflow && dst.bot_role && !['timekeep', 'report', src.bot_role].includes(dst.bot_role)) {
            throw Error('Nhóm đã có nghiệp vụ khác: ' + key);
        }
        const settings = { ...dst.approval_settings };
        if (src.approval_settings?.sales_approval) settings.sales_approval = src.approval_settings.sales_approval;
        await db.query(`UPDATE public.telegram_groups SET bot_role=$2, sync_routing=$3, approval_settings=$4 WHERE id=$1`,
            [dst.id, src.bot_role, { ...old, ...routing }, settings]);
        await db.query(`INSERT INTO public.group_report_forms
            (group_id, form_name, effective_note, require_invoice_media, fields, is_active)
            SELECT $1, form_name, effective_note, require_invoice_media, fields, true
            FROM public.group_report_forms WHERE group_id=$2 AND is_active
            AND NOT EXISTS (SELECT 1 FROM public.group_report_forms WHERE group_id=$1)`, [dst.id, src.id]);
    }
    return { configured: Object.keys(targets), missing };
}
