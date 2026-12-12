import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createGroupTelesaleReport } from '../application/build-group-telesale-report.js';
import { buildTelesaleGroupBusinessReport } from '../domain/telesale-messages.js';

const GROUPS = [
    { id: 1, telegram_group_id: '-100111', group_name: '00. BC TELESALE', bot_role: 'telesale' },
    { id: 2, telegram_group_id: '-100222', group_name: '222. BC CHI TIÊU ADS TEAM ADSUP AGENCY', bot_role: 'telesale' }
];

const REPORTS = [
    {
        employee_id: 'e1', full_name: 'Nguyễn Hồng Việt',
        so_nhan: 5, so_trung_knc_vang: 0, tong_lich: 1, tong_toi_hnay: 1,
        tong_bong_hnay: 0, lich_ngay_mai: 0, tong_ds_hnay: 3000000
    },
    {
        employee_id: 'e2', full_name: 'Trịnh Khánh Phương',
        so_nhan: 7, so_trung_knc_vang: 2, tong_lich: 1, tong_toi_hnay: 1,
        tong_bong_hnay: 1, lich_ngay_mai: 1, tong_ds_hnay: 0
    }
];

const TOTALS = {
    so_nhan: 12, tong_vang: 2, tong_lich: 2, tong_toi: 2,
    tong_bong: 1, lich_ngay_mai: 1, tong_ds: 3000000
};

const MEMBERS = [
    { id: 'e1', full_name: 'Nguyễn Hồng Việt' },
    { id: 'e2', full_name: 'Trịnh Khánh Phương' },
    { id: 'e3', full_name: 'Hoàng Bả Son' }
];

function createRepo(overrides = {}) {
    return {
        async findActiveTelesaleGroups() { return GROUPS; },
        async getDailyGroupSummary(groupId, date) {
            return { reports: REPORTS, totals: TOTALS, dynamicTotals: {}, byService: {}, byProject: {} };
        },
        async findMembersInTelesaleGroup() { return MEMBERS; },
        ...overrides
    };
}

describe('Báo cáo telesale nhóm theo ngày (NLU)', () => {
    test('khớp nhóm telesale không cần dấu/không cần chữ "nhóm", tin có đủ tổng + chi tiết + chưa nộp', async () => {
        const build = createGroupTelesaleReport({ telesaleRepository: createRepo() });
        const result = await build({ groupQuery: 'telesale', fromDate: '2026-10-19' });

        assert.equal(result.groups.length, 1);
        assert.equal(result.groups[0].group_name, '00. BC TELESALE');
        const text = result.text;
        assert.match(text, /BÁO CÁO TELESALE — 00\. BC TELESALE/);
        assert.match(text, /Ngày: <b>19\/10\/2026<\/b>/);
        assert.match(text, /TỔNG CẢ NHÓM \(2 đã nộp\)/);
        assert.match(text, /Lịch chốt: <b>2<\/b> \(16\.7% ⚠️ \(&lt;25%\)\)/);
        assert.match(text, /Khách tới: <b>2<\/b> \(16\.7% ✅\)/);
        assert.match(text, /Tổng doanh số: <b>3\.000\.000 đ<\/b>/);
        assert.match(text, /Nguyễn Hồng Việt/);
        assert.match(text, /Lịch chốt: <b>1<\/b> \(20% ⚠️ \(&lt;25%\)\) \| Khách tới: <b>1<\/b> \(20% 🌟 \(&gt;19%\)\)/);
        assert.match(text, /⚠️ <b>Chưa nộp báo cáo \(1\):<\/b> Hoàng Bả Son/);
        // Badge phải escape dấu < > vì tin gửi với parse_mode HTML (lỗi thật 20/10: "Unsupported start tag")
        assert.doesNotMatch(text, /<(?![a-zA-Z/])/);
    });

    test('nhóm không phải telesale (kho) hoặc rỗng thì trả null để rơi về chấm công', async () => {
        const build = createGroupTelesaleReport({ telesaleRepository: createRepo() });
        assert.equal(await build({ groupQuery: 'kho', fromDate: '2026-10-19' }), null);
        assert.equal(await build({ groupQuery: 'abcxyz', fromDate: '2026-10-19' }), null);
        assert.equal(await build({ groupQuery: null, fromDate: '2026-10-19' }), null);
        assert.equal(await build({ groupQuery: 'telesale', fromDate: null }), null);
    });

    test('canViewGroup false thì coi như không khớp (caller trả lỗi quyền qua luồng chấm công)', async () => {
        const build = createGroupTelesaleReport({ telesaleRepository: createRepo() });
        const result = await build({
            groupQuery: 'telesale', fromDate: '2026-10-19',
            canViewGroup: () => false
        });
        assert.equal(result, null);
    });

    test('ngày không ai nộp: hiện tổng bằng 0 kèm ghi chú chưa ai nộp', async () => {
        const repo = createRepo({
            async getDailyGroupSummary() { return { reports: [], totals: { so_nhan: 0, tong_vang: 0, tong_lich: 0, tong_toi: 0, tong_bong: 0, lich_ngay_mai: 0, tong_ds: 0 } }; }
        });
        const build = createGroupTelesaleReport({ telesaleRepository: repo });
        const result = await build({ groupQuery: 'telesale', fromDate: '2026-10-18' });
        assert.match(result.text, /Chưa có ai nộp báo cáo trong ngày này/);
        assert.match(result.text, /Chưa nộp báo cáo \(3\):<\/b> Nguyễn Hồng Việt, Trịnh Khánh Phương, Hoàng Bả Son/);
    });

    test('nhiều nhóm telesale khớp cùng lúc thì gộp cả hai báo cáo', async () => {
        const repo = createRepo({
            async findActiveTelesaleGroups() { return GROUPS; }
        });
        const build = createGroupTelesaleReport({ telesaleRepository: repo });
        const result = await build({ groupQuery: 'bc', fromDate: '2026-10-19' });
        assert.equal(result.groups.length, 2);
        assert.match(result.text, /00\. BC TELESALE/);
        assert.match(result.text, /222\. BC CHI TIÊU ADS TEAM ADSUP AGENCY/);
    });

    test('builder escape tên nhân sự chứa ký tự HTML', () => {
        const text = buildTelesaleGroupBusinessReport({
            groupName: '00. BC TELESALE',
            dateStr: '19/10/2026',
            reports: [{ employee_id: 'e1', full_name: 'A <b>X</b>', so_nhan: 2, tong_lich: 0, tong_toi_hnay: 0, tong_bong_hnay: 0, lich_ngay_mai: 0, tong_ds_hnay: 0 }],
            totals: TOTALS,
            members: []
        });
        assert.match(text, /A &lt;b&gt;X&lt;\/b&gt;/);
    });
});

describe('Báo cáo ADS theo form cấu hình (BY_SERVICE)', () => {
    const ADS_FIELDS = [
        { key: 'noi_dung', label: 'Nội dung', category: 'INPUT', type: 'text' },
        { key: 'tong_chi_tieu', label: 'Tổng chi tiêu', category: 'INPUT', type: 'currency' },
        { key: 'tong_mess', label: 'Tổng Mess', category: 'INPUT', type: 'number' },
        { key: 'tong_so', label: 'Tổng số (SĐT)', category: 'INPUT', type: 'number' },
        { key: 'tong_ds', label: 'Tổng Doanh số', category: 'INPUT', type: 'currency' },
        { key: 'tong_ds_cong_don', label: 'Tổng DS cộng dồn', category: 'CALCULATED', type: 'currency' },
        { key: 'tong_chi_tieu_cong_don', label: 'Tổng chi tiêu cộng dồn', category: 'CALCULATED', type: 'currency' },
        { key: 'ty_le_ads_cong_don', label: '% Ads cộng dồn', category: 'CALCULATED', type: 'percentage' },
        { key: 'ghi_chu', label: 'Ghi chú / Vấn đề cần xử lý', category: 'INPUT', type: 'text' }
    ];

    const ADS_REPORTS = [
        { employee_id: 'a1', full_name: 'Nguyễn Văn Ninh', service_name: 'Cổng', report_slot: '12h', submitted_at: '2026-10-19T05:10:00Z',
            report_values: { tong_chi_tieu: 247124, tong_mess: 13, tong_so: 4, tong_ds: 0, tong_ds_cong_don: 0, tong_chi_tieu_cong_don: 247124, ty_le_ads_cong_don: 0, ghi_chu: 'sáng tt rẻ' } },
        { employee_id: 'a1', full_name: 'Nguyễn Văn Ninh', service_name: 'Cổng', report_slot: '18h', submitted_at: '2026-10-19T11:30:00Z',
            report_values: { tong_chi_tieu: 622888, tong_mess: 16, tong_so: 6, tong_ds: 0, tong_ds_cong_don: 0, tong_chi_tieu_cong_don: 870012, ty_le_ads_cong_don: 0, ghi_chu: 'chiều tiêu chạy thêm' } },
        { employee_id: 'a2', full_name: 'Đức Bé Adsup', service_name: 'căng da', report_slot: '18h', submitted_at: '2026-10-19T11:35:00Z',
            report_values: { tong_chi_tieu: 1090842, tong_mess: 0, tong_so: 0, tong_ds: 0 } }
    ];

    function createAdsRepo() {
        return createRepo({
            async getDailyGroupSummary() {
                return { reports: ADS_REPORTS, totals: {}, dynamicTotals: {}, byService: {}, byProject: {} };
            },
            async getFormConfig() {
                return { fields: ADS_FIELDS, features: { summary_template: 'BY_SERVICE' } };
            }
        });
    }

    test('nhóm BY_SERVICE: tổng nhóm + theo dịch vụ + gộp mốc cùng người + ghi chú', async () => {
        const build = createGroupTelesaleReport({ telesaleRepository: createAdsRepo() });
        const result = await build({ groupQuery: 'chi tieu', fromDate: '2026-10-19' });

        assert.match(result.text, /BÁO CÁO ADS — 222\. BC CHI TIÊU ADS TEAM ADSUP AGENCY/);
        assert.match(result.text, /TỔNG CẢ NHÓM \(2 đã nộp\)/);
        assert.match(result.text, /Tổng chi tiêu: <b>1\.960\.854 đ<\/b>/);
        assert.match(result.text, /Tổng Mess: <b>29<\/b>/);
        assert.match(result.text, /Tổng chi tiêu cộng dồn: <b>1\.117\.136 đ<\/b>/);
        assert.match(result.text, /% Ads cộng dồn: <b>0%<\/b>/);
        assert.match(result.text, /<b>Cổng<\/b> — Tổng chi tiêu: <b>870\.012 đ<\/b> \| Tổng Mess: <b>29<\/b>/);
        assert.match(result.text, /<b>căng da<\/b> — Tổng chi tiêu: <b>1\.090\.842 đ<\/b>/);
        assert.match(result.text, /1\. <b>Nguyễn Văn Ninh<\/b> — Cổng \(2 mốc: 12h, 18h\)/);
        assert.match(result.text, /Tổng chi tiêu: <b>870\.012 đ<\/b>/);
        assert.match(result.text, /Tổng chi tiêu cộng dồn: <b>870\.012 đ<\/b>/);
        assert.match(result.text, /Ghi chú: <i>chiều tiêu chạy thêm<\/i>/);
        assert.match(result.text, /2\. <b>Đức Bé Adsup<\/b> — căng da \(1 mốc: 18h\)/);
        assert.equal(result.text.split('Nguyễn Văn Ninh').length - 1, 1, 'cùng người nộp 2 mốc chỉ hiện 1 khối');
    });

    test('không in dòng cột tele truyền thống cho nhóm ADS', async () => {
        const build = createGroupTelesaleReport({ telesaleRepository: createAdsRepo() });
        const result = await build({ groupQuery: 'chi tieu', fromDate: '2026-10-19' });
        assert.doesNotMatch(result.text, /Số nhận|Lịch chốt|Khách tới|Khách bong/);
    });
});

describe('Báo cáo nhóm field riêng (BY_EMPLOYEE dạng XÂY DỰNG 24H)', () => {
    const BD24H_FIELDS = [
        { key: 'so_nhan', label: 'Số nhận', category: 'INPUT', type: 'number' },
        { key: 'so_trung_knc_vang', label: 'Số trùng / KNC/ Văng (trên 200km)', category: 'INPUT', type: 'number' },
        { key: 'so_don_chot_moi', label: 'Số đơn chốt mới', category: 'INPUT', type: 'number' },
        { key: 'so_don_chot_cu', label: 'Số đơn chốt cũ', category: 'INPUT', type: 'number' },
        { key: 'tong_ds_hnay', label: 'TỔNG DS hnay', category: 'INPUT', type: 'currency' },
        { key: 'tong_ds_thang', label: 'Tổng DS cộng dồn tháng', category: 'CALCULATED', type: 'currency' },
        { key: 'tong_khach_chot', label: 'Tổng khách chốt cộng dồn', category: 'CALCULATED', type: 'number' },
        { key: 'ty_le_chot', label: 'Tỷ lệ khách chốt cộng dồn', category: 'CALCULATED', type: 'percentage' }
    ];

    const BD24H_REPORTS = [
        { employee_id: 'b1', full_name: 'Telesale 1367', report_slot: 'DAILY', submitted_at: '2026-10-19T12:00:00Z',
            report_values: { so_nhan: 3, ty_le_chot: 33.33, tong_ds_hnay: 120408000, tong_ds_thang: 498528000, so_don_chot_cu: 1, so_don_chot_moi: 0, tong_khach_chot: 1, so_trung_knc_vang: 0 } }
    ];

    test('chỉ hiện field có trong form + mục 🤖 BOT tự tính', async () => {
        const repo = createRepo({
            async findActiveTelesaleGroups() {
                return [...GROUPS, { id: 3, telegram_group_id: '-100333', group_name: '00. BC XÂY DỰNG 24H', bot_role: 'telesale' }];
            },
            async getDailyGroupSummary() { return { reports: BD24H_REPORTS, totals: {} }; },
            async getFormConfig() { return { fields: BD24H_FIELDS, features: { summary_template: 'BY_EMPLOYEE' } }; }
        });
        const build = createGroupTelesaleReport({ telesaleRepository: repo });
        const result = await build({ groupQuery: '24h', fromDate: '2026-10-19' });

        assert.match(result.text, /BÁO CÁO TELESALE — 00\. BC XÂY DỰNG 24H/);
        assert.match(result.text, /Số nhận: <b>3<\/b>/);
        assert.match(result.text, /Số đơn chốt mới: <b>0<\/b>/);
        assert.match(result.text, /Số đơn chốt cũ: <b>1<\/b>/);
        assert.match(result.text, /Doanh số: <b>120\.408\.000 đ<\/b>/);
        assert.match(result.text, /🤖 Tổng DS cộng dồn tháng: <b>498\.528\.000 đ<\/b>/);
        assert.match(result.text, /🤖 Tỷ lệ khách chốt cộng dồn: <b>33\.3%<\/b>/);
        assert.doesNotMatch(result.text, /Lịch chốt|Khách tới|Khách bong|Lịch mai/);
    });
});
