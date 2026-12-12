/**
 * Use case: Báo cáo telesale tổng hợp theo nhóm cho 1 ngày bất kỳ.
 * Được task-management gọi khi NLU gặp "báo cáo [tên nhóm telesale] [ngày]".
 * Render theo đúng form cấu hình của từng nhóm: BY_SERVICE → báo cáo ADS (field động),
 * còn lại → báo cáo tele truyền thống chỉ hiện field có trong form.
 * Trả về null nếu groupQuery không khớp nhóm telesale nào để caller rơi về báo cáo chấm công.
 */

import { buildTelesaleGroupBusinessReport, buildTelesaleGroupAdsReport } from '../domain/telesale-messages.js';

export function createGroupTelesaleReport({ telesaleRepository }) {
    const normalize = text => String(text || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

    return async function buildGroupTelesaleReport({ groupQuery, fromDate, canViewGroup = null }) {
        if (!groupQuery || !fromDate) return null;
        const requested = normalize(groupQuery);
        if (!requested) return null;

        const groups = await telesaleRepository.findActiveTelesaleGroups();
        const matched = (groups || []).filter(g => {
            const name = normalize(g.group_name);
            if (!name) return false;
            if (!(name.includes(requested) || requested.includes(name))) return false;
            return canViewGroup ? Boolean(canViewGroup(g)) : true;
        });
        if (!matched.length) return null;

        const displayDate = String(fromDate).split('-').reverse().join('/');
        const parts = [];
        for (const g of matched) {
            const summary = await telesaleRepository.getDailyGroupSummary(g.telegram_group_id, fromDate);
            let members = [];
            try {
                members = (await telesaleRepository.findMembersInTelesaleGroup(g.telegram_group_id)) || [];
            } catch {
                members = [];
            }

            let config = null;
            if (typeof telesaleRepository.getFormConfig === 'function') {
                try {
                    config = await telesaleRepository.getFormConfig(g.telegram_group_id);
                } catch {
                    config = null;
                }
            }
            const fields = config?.fields || null;
            const isAds = config?.features?.summary_template === 'BY_SERVICE';

            let monthlySummary = null;
            if (isAds && typeof telesaleRepository.getMonthlyTeamSummaryByProject === 'function') {
                try {
                    const [y, m] = String(fromDate).split('-');
                    const startOfMonth = `${y}-${m}-01`;
                    monthlySummary = await telesaleRepository.getMonthlyTeamSummaryByProject({
                        telegramGroupId: g.telegram_group_id,
                        fromDate: startOfMonth,
                        toDate: fromDate
                    });
                } catch {
                    monthlySummary = null;
                }
            }

            parts.push(isAds
                ? buildTelesaleGroupAdsReport({
                    groupName: g.group_name,
                    dateStr: displayDate,
                    reports: summary?.reports || [],
                    members,
                    fields,
                    monthlySummary
                })
                : buildTelesaleGroupBusinessReport({
                    groupName: g.group_name,
                    dateStr: displayDate,
                    reports: summary?.reports || [],
                    totals: summary?.totals || {},
                    members,
                    fields
                }));
        }
        return { text: parts.join('\n\n'), groups: matched };
    };
}
