import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createSendMonthlyAdsSummary } from '../application/send-monthly-ads-summary.js';
import { registerTelesaleCrons } from '../interfaces/cron/register-telesale-crons.js';
import { buildTelesaleDailyTeamSummary, buildTelesaleReminderMessage } from '../domain/telesale-messages.js';

function monthlyData() {
    return {
        employees: [
            {
                employeeName: 'Nguyễn Văn A',
                projects: [{ projectName: 'US', chiTieu: 1000000, mess: 10, so: 2, doanhSo: 5000000 }],
                totals: { chiTieu: 1000000, mess: 10, so: 2, doanhSo: 5000000, tyLeAds: 20 }
            }
        ],
        teamTotals: { chiTieu: 1000000, mess: 10, so: 2, doanhSo: 5000000, tyLeAds: 20 }
    };
}

function baseRepository({ reportedIds = ['emp-1', 'emp-2'], monthly = monthlyData() } = {}) {
    return {
        findActiveTelesaleGroups: async () => [
            { telegram_group_id: '-5492969929', group_name: '222. BC CHI TIÊU ADS TEAM ADSUP AGENCY' }
        ],
        findMembersInTelesaleGroup: async () => [
            { id: 'emp-1', telegram_id: '1001', full_name: 'Nguyễn Văn A' },
            { id: 'emp-2', telegram_id: '1002', full_name: 'Trần Văn B' }
        ],
        findReportedEmployeeIds: async () => reportedIds,
        hasEmployeeWorkedToday: async () => true,
        getMonthlyTeamSummaryByProject: async ({ reportSlot }) => {
            assert.equal(reportSlot, '09h');
            return monthly;
        },
        acquireNotificationLock: async () => true
    };
}

describe('ADS monthly summary at 09h', () => {
    test('tin nhắc không còn chèn form mẫu báo cáo dài', () => {
        const message = buildTelesaleReminderMessage({
            groupName: 'Nhóm Ads',
            pendingStaff: [{ full_name: 'Nguyễn Văn A', telegram_id: '1001' }],
            slotId: '09h',
            slotLabel: '09h',
            deadlineTime: '10:00',
            isOverdueReminder: true,
            overdueHours: 1,
            overdueMinutes: 30
        });

        assert.match(message, /Nguyễn Văn A/);
        assert.doesNotMatch(message, /<code>|Chạm vào khung|Mọi người điền đúng tên/);
    });

    test('mẫu cuối ngày gọn theo dịch vụ', () => {
        const message = buildTelesaleDailyTeamSummary({
            dateStr: '21/10/2026',
            summaryTemplate: 'BY_SERVICE',
            isFinalDailySummary: true,
            dynamicTotals: { tong_chi_tieu: 5798485, tong_mess: 28, tong_so: 19, tong_ds: 0 },
            byService: {
                'Cổng': { totals: { tong_chi_tieu: 906443, tong_mess: 20, tong_so: 11, tong_ds: 0 } },
                'Căng chỉ': { totals: { tong_chi_tieu: 3406041, tong_mess: 12, tong_so: 5, tong_ds: 0 } }
            }
        });

        assert.match(message, /TỔNG KẾT ADS CUỐI NGÀY/);
        assert.match(message, /🎯 <b>TỔNG TOÀN ĐỘI<\/b>/);
        assert.match(message, /Chi tiêu: <b>5\.798\.485 đ<\/b> \| Mess: <b>28<\/b> \| Số: <b>19<\/b>/);
        assert.doesNotMatch(message, /🟠 <b>Cổng<\/b>/);
        assert.doesNotMatch(message, /Tổng DS cộng dồn|Tổng chi tiêu cộng dồn|% Ads cộng dồn/);
    });

    test('gửi ngay sau khi toàn bộ nhân sự đi làm đã nộp mốc 09h', async () => {
        const sent = [];
        const sendSummary = createSendMonthlyAdsSummary({
            telesaleRepository: baseRepository(),
            bot: { telegram: { sendMessage: async (...args) => sent.push(args) } },
            now: () => new Date('2026-10-22T02:05:00Z') // 09:05 VN
        });

        const result = await sendSummary('-5492969929', { force: false });

        assert.equal(result.results[0].sent, true);
        assert.equal(result.results[0].forced, false);
        assert.equal(sent.length, 2);
        assert.match(sent[0][1], /BÁO CÁO ADS THEO DỰ ÁN/);
        assert.match(sent[0][1], /TỔNG CỘNG TOÀN TEAM/);
        assert.match(sent[1][1], /BÁO CÁO ADS THEO NHÂN SỰ/);
        assert.match(sent[1][1], /Nguyễn Văn A/i);
    });

    test('10:01 vẫn gửi nếu còn người chưa nộp, nhưng không gửi báo cáo rỗng', async () => {
        const sent = [];
        const sendSummary = createSendMonthlyAdsSummary({
            telesaleRepository: baseRepository({ reportedIds: ['emp-1'] }),
            bot: { telegram: { sendMessage: async (...args) => sent.push(args) } },
            now: () => new Date('2026-10-22T03:01:00Z') // 10:01 VN
        });

        const result = await sendSummary('-5492969929', { force: true });

        assert.equal(result.results[0].sent, true);
        assert.equal(result.results[0].forced, true);
        assert.equal(sent.length, 2);
    });

    test('cron không dùng báo cáo tháng cho 12h/18h', async () => {
        const events = [];
        let currentNow = new Date('2026-10-22T02:05:00Z'); // 09:05 VN
        let callback = null;
        const cron = {
            schedule: (_expr, cb) => {
                callback = cb;
                return { stop() {} };
            }
        };
        const repo = {
            findActiveTelesaleGroups: async () => [{ telegram_group_id: '-1', group_name: 'Ads' }],
            getFormConfig: async () => ({
                features: { summary_template: 'BY_SERVICE', schedule_mode: 'MULTI_SLOT' },
                schedule_settings: {
                    schedule_mode: 'MULTI_SLOT',
                    slots: [
                        { id: '09h', remind_time: '09:00', deadline_time: '10:00', summary_time: '10:01' },
                        { id: '12h', remind_time: '12:00', deadline_time: '13:00', summary_time: '13:01' },
                        { id: '18h', remind_time: '18:00', deadline_time: '19:00', summary_time: '19:01' }
                    ]
                }
            })
        };

        registerTelesaleCrons({
            cron,
            telesaleRepository: repo,
            sendTelesaleReminder: async () => {},
            scanTelesaleDeadline: async () => {},
            summarizeDailyTelesale: async (_groupId, _fields, options) => events.push({ type: 'daily', options }),
            sendMonthlyAdsSummary: async (_groupId, options) => events.push({ type: 'monthly', options }),
            now: () => currentNow
        });

        await callback();
        assert.deepEqual(events, [{ type: 'monthly', options: { force: false, slotId: '09h' } }]);

        currentNow = new Date('2026-10-22T06:01:00Z'); // 13:01 VN
        await callback();
        assert.deepEqual(events[1], { type: 'daily', options: { slotId: '12h' } });
    });

    test('chỉ cần đủ 3 người báo cáo là gửi luôn, khi mới có 2 người thì tiếp tục chờ', async () => {
        const repo3 = {
            findActiveTelesaleGroups: async () => [
                { telegram_group_id: '-5492969929', group_name: 'Ads 3 people' }
            ],
            findMembersInTelesaleGroup: async () => [
                { id: 'emp-1', full_name: 'Đức' },
                { id: 'emp-2', full_name: 'Ninh' },
                { id: 'emp-3', full_name: 'Việt' }
            ],
            getFormConfig: async () => ({
                schedule_settings: { min_required_reports: 3 }
            }),
            findReportedEmployeeIds: async () => ['emp-1', 'emp-2'],
            countReportedEmployees: async () => 2,
            getMonthlyTeamSummaryByProject: async () => monthlyData(),
            acquireNotificationLock: async () => true
        };

        const sent = [];
        const sendSummary = createSendMonthlyAdsSummary({
            telesaleRepository: repo3,
            bot: { telegram: { sendMessage: async (...args) => sent.push(args) } },
            now: () => new Date('2026-10-22T02:05:00Z')
        });

        // Mới 2 người: chưa gửi, đang chờ người thứ 3
        const res2 = await sendSummary('-5492969929', { force: false });
        assert.equal(res2.results[0].sent, false);
        assert.equal(res2.results[0].waiting, true);
        assert.equal(res2.results[0].reportedCount, 2);
        assert.equal(sent.length, 0);

        // Đủ 3 người nộp: gửi luôn báo cáo lũy kế
        repo3.findReportedEmployeeIds = async () => ['emp-1', 'emp-2', 'emp-3'];
        repo3.countReportedEmployees = async () => 3;

        const res3 = await sendSummary('-5492969929', { force: false });
        assert.equal(res3.results[0].sent, true);
        assert.equal(res3.results[0].waiting, undefined);
        assert.equal(res3.results[0].reportedCount, 3);
        assert.equal(sent.length, 2);
    });

    test('submitTelesaleReport kích hoạt sendMonthlyAdsSummary ngay sau khi nộp mốc 09h', async () => {
        const { createSubmitTelesaleReport } = await import('../application/submit-telesale-report.js');
        let summaryTriggered = false;
        const fakeSummary = async (groupId, options) => {
            summaryTriggered = true;
            assert.equal(groupId, '-5492969929');
            assert.equal(options.slotId, '09h');
        };

        const submitReport = createSubmitTelesaleReport({
            telesaleRepository: {
                findOrCreateEmployee: async () => ({ id: 'emp-3', full_name: 'Việt' }),
                getMonthlyPreviousRevenue: async () => 0,
                getFormConfig: async () => null,
                upsertDailyReport: async () => ({ id: 1 })
            },
            telesaleSheetSync: null,
            bot: null,
            sendMonthlyAdsSummary: fakeSummary
        });

        await submitReport({
            telegramGroupId: '-5492969929',
            telegramUserId: '1003',
            reportSlot: '09h',
            payload: { employee_name: 'Việt', report_slot: '09h' }
        });

        assert.equal(summaryTriggered, true);
    });
});
