import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createSendEveningAdsSummary } from '../application/send-evening-ads-summary.js';
import { buildTelesaleDailyTeamSummary } from '../domain/telesale-messages.js';

describe('ADS Evening Summary Workflow (Mốc 18h / Cuối ngày)', () => {
    test('1. Nếu tất cả ads đều gửi báo cáo đủ trước 19h thì gửi báo cáo luôn sau đó', async () => {
        const locks = new Set();
        const sentSummaries = [];

        const mockRepo = {
            findActiveTelesaleGroups: async () => [
                { telegram_group_id: '-5492969929', group_name: 'Ads Team' }
            ],
            getFormConfig: async () => ({
                features: { summary_template: 'BY_SERVICE' },
                schedule_settings: {
                    slots: [
                        { id: '09h' },
                        { id: '12h' },
                        { id: '18h', summary_time: '19:01' }
                    ],
                    min_required_reports: 3
                }
            }),
            findMembersInTelesaleGroup: async () => [
                { id: 'emp-1', full_name: 'Đức' },
                { id: 'emp-2', full_name: 'Ninh' },
                { id: 'emp-3', full_name: 'Việt' }
            ],
            findReportedEmployeeIds: async () => ['emp-1', 'emp-2'],
            countReportedEmployees: async () => 2,
            hasNotificationLock: async (key) => locks.has(key),
            acquireNotificationLock: async (key) => {
                if (locks.has(key)) return false;
                locks.add(key);
                return true;
            }
        };

        const mockSummarize = async (groupId, fields, options) => {
            sentSummaries.push({ groupId, fields, options });
        };

        const sendEveningSummary = createSendEveningAdsSummary({
            telesaleRepository: mockRepo,
            summarizeDailyTelesale: mockSummarize,
            now: () => new Date('2026-11-17T11:30:00Z') // 18:30 VN
        });

        // Khi mới có 2/3 người: chưa gửi, tiếp tục chờ
        const resWaiting = await sendEveningSummary('-5492969929');
        assert.equal(resWaiting.results[0].sent, false);
        assert.equal(resWaiting.results[0].waiting, true);
        assert.equal(sentSummaries.length, 0);

        // Khi người thứ 3 nộp đủ trước 19h (18:45 VN):
        mockRepo.findReportedEmployeeIds = async () => ['emp-1', 'emp-2', 'emp-3'];
        mockRepo.countReportedEmployees = async () => 3;

        const resComplete = await sendEveningSummary('-5492969929');
        assert.equal(resComplete.results[0].sent, true);
        assert.equal(resComplete.results[0].type, 'complete');
        assert.equal(sentSummaries.length, 1);
        assert.equal(sentSummaries[0].options.isCompleteSummary, true);
        assert.equal(sentSummaries[0].options.wasPostPartial, false);
        assert.equal(locks.has('summary:-5492969929:2026-11-17:18h:complete'), true);

        // Sau đó đến 19:01 cron: không gửi lặp lại vì đã gửi đầy đủ rồi
        const resCron1901 = await sendEveningSummary('-5492969929', { isCronSummaryTime: true });
        assert.equal(resCron1901.results[0].sent, false);
        assert.equal(resCron1901.results[0].reason, 'COMPLETE_ALREADY_SENT');
        assert.equal(sentSummaries.length, 1);
    });

    test('2. Tại 19h (19:01 cron): nếu ai đã báo cáo rồi thì gửi báo cáo trước (partial)', async () => {
        const locks = new Set();
        const sentSummaries = [];

        const mockRepo = {
            findActiveTelesaleGroups: async () => [
                { telegram_group_id: '-5492969929', group_name: 'Ads Team' }
            ],
            getFormConfig: async () => ({
                features: { summary_template: 'BY_SERVICE' },
                schedule_settings: {
                    slots: [{ id: '18h', summary_time: '19:01' }],
                    min_required_reports: 3
                }
            }),
            findMembersInTelesaleGroup: async () => [
                { id: 'emp-1', full_name: 'Đức' },
                { id: 'emp-2', full_name: 'Ninh' },
                { id: 'emp-3', full_name: 'Việt' }
            ],
            findReportedEmployeeIds: async () => ['emp-1', 'emp-2'],
            countReportedEmployees: async () => 2,
            hasNotificationLock: async (key) => locks.has(key),
            acquireNotificationLock: async (key) => {
                if (locks.has(key)) return false;
                locks.add(key);
                return true;
            }
        };

        const mockSummarize = async (groupId, fields, options) => {
            sentSummaries.push({ groupId, fields, options });
        };

        const sendEveningSummary = createSendEveningAdsSummary({
            telesaleRepository: mockRepo,
            summarizeDailyTelesale: mockSummarize,
            now: () => new Date('2026-11-17T12:01:00Z') // 19:01 VN
        });

        // Kích hoạt từ cron 19:01
        const resPartial = await sendEveningSummary('-5492969929', { isCronSummaryTime: true });
        assert.equal(resPartial.results[0].sent, true);
        assert.equal(resPartial.results[0].type, 'partial');
        assert.equal(sentSummaries.length, 1);
        assert.equal(sentSummaries[0].options.isPreliminary, true);
        assert.equal(locks.has('summary:-5492969929:2026-11-17:18h:partial'), true);
        assert.equal(locks.has('summary:-5492969929:2026-11-17:18h:complete'), false);
    });

    test('3. Sau 19h: thiếu ai bổ sung thì chờ báo cáo HẾT rồi mới gửi tổng', async () => {
        const locks = new Set(['summary:-5492969929:2026-11-17:18h:partial']);
        const sentSummaries = [];

        // Giả sử có 4 thành viên, lúc 19h mới có 1 người nộp
        const mockRepo = {
            findActiveTelesaleGroups: async () => [
                { telegram_group_id: '-5492969929', group_name: 'Ads Team' }
            ],
            getFormConfig: async () => ({
                features: { summary_template: 'BY_SERVICE' },
                schedule_settings: {
                    slots: [{ id: '18h', summary_time: '19:01' }],
                    min_required_reports: 3
                }
            }),
            findMembersInTelesaleGroup: async () => [
                { id: 'emp-1', full_name: 'Đức' },
                { id: 'emp-2', full_name: 'Ninh' },
                { id: 'emp-3', full_name: 'Việt' }
            ],
            findReportedEmployeeIds: async () => ['emp-1'],
            countReportedEmployees: async () => 1,
            hasNotificationLock: async (key) => locks.has(key),
            acquireNotificationLock: async (key) => {
                if (locks.has(key)) return false;
                locks.add(key);
                return true;
            }
        };

        const mockSummarize = async (groupId, fields, options) => {
            sentSummaries.push({ groupId, fields, options });
        };

        const sendEveningSummary = createSendEveningAdsSummary({
            telesaleRepository: mockRepo,
            summarizeDailyTelesale: mockSummarize,
            now: () => new Date('2026-11-17T12:15:00Z') // 19:15 VN
        });

        // 19:15 VN: Người thứ 2 bổ sung -> Vẫn thiếu người thứ 3 -> CHỜ, KHÔNG GỬI
        mockRepo.findReportedEmployeeIds = async () => ['emp-1', 'emp-2'];
        mockRepo.countReportedEmployees = async () => 2;

        const resStillMissing = await sendEveningSummary('-5492969929');
        assert.equal(resStillMissing.results[0].sent, false);
        assert.equal(resStillMissing.results[0].waiting, true);
        assert.equal(sentSummaries.length, 0);

        // 19:30 VN: Người thứ 3 bổ sung -> ĐÃ ĐỦ TẤT CẢ -> GỬI TỔNG KẾT ĐẦY ĐỦ
        mockRepo.findReportedEmployeeIds = async () => ['emp-1', 'emp-2', 'emp-3'];
        mockRepo.countReportedEmployees = async () => 3;

        const resCompleted = await sendEveningSummary('-5492969929');
        assert.equal(resCompleted.results[0].sent, true);
        assert.equal(resCompleted.results[0].type, 'complete');
        assert.equal(resCompleted.results[0].wasPostPartial, true);
        assert.equal(sentSummaries.length, 1);
        assert.equal(sentSummaries[0].options.isCompleteSummary, true);
        assert.equal(sentSummaries[0].options.wasPostPartial, true);
        assert.equal(locks.has('summary:-5492969929:2026-11-17:18h:complete'), true);

        // Bổ sung chỉnh sửa sau đó: không gửi lặp lại
        const resSubsequent = await sendEveningSummary('-5492969929');
        assert.equal(resSubsequent.results[0].sent, false);
        assert.equal(resSubsequent.results[0].reason, 'COMPLETE_ALREADY_SENT');
        assert.equal(sentSummaries.length, 1);
    });

    test('4. Tiêu đề và ghi chú hiển thị đúng theo loại báo cáo', () => {
        const dummyData = {
            dateStr: '17/11/2026',
            reportSlot: '18h',
            summaryTemplate: 'BY_SERVICE',
            byService: {
                'Căng chỉ': {
                    totals: { tong_chi_tieu: 1000000, tong_mess: 10, tong_so: 5, tong_ds: 2000000 }
                }
            },
            dynamicTotals: { tong_chi_tieu: 1000000, tong_mess: 10, tong_so: 5, tong_ds: 2000000 }
        };

        // Báo cáo trước 19h (tạm tính)
        const msgPartial = buildTelesaleDailyTeamSummary({
            ...dummyData,
            isPreliminary: true
        });
        assert.ok(msgPartial.includes('(BÁO CÁO TRƯỚC 19H)'));
        assert.ok(msgPartial.includes('Báo cáo trước 19h'));

        // Báo cáo đầy đủ sau khi bổ sung
        const msgCompleteAfterPartial = buildTelesaleDailyTeamSummary({
            ...dummyData,
            isCompleteSummary: true,
            wasPostPartial: true
        });
        assert.ok(msgCompleteAfterPartial.includes('(TỔNG KẾT ĐẦY ĐỦ)'));
        assert.ok(msgCompleteAfterPartial.includes('Đã nhận đủ báo cáo bổ sung'));

        // Báo cáo đầy đủ trước 19h
        const msgCompleteEarly = buildTelesaleDailyTeamSummary({
            ...dummyData,
            isCompleteSummary: true,
            wasPostPartial: false
        });
        assert.ok(msgCompleteEarly.includes('📊 <b>TỔNG HỢP BC CỘNG DỒN TẤT CẢ DỰ ÁN</b>'));
    });
});
