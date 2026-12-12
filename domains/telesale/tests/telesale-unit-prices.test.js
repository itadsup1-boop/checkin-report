import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    buildDynamicTelesaleReportMessage,
    buildMonthlyTeamSummaryByProjectMessage,
    buildTelesaleDailyTeamSummary
} from '../domain/telesale-messages.js';

test('ADS individual report shows unit cost per mess and per phone number', () => {
    const message = buildDynamicTelesaleReportMessage({
        employeeName: 'Nguyễn Văn A',
        dateStr: '22/10/2026',
        reportSlot: '18h',
        serviceName: 'Cổng',
        fields: [
            { key: 'tong_chi_tieu', category: 'INPUT', data_type: 'currency', order_index: 1 },
            { key: 'tong_mess', category: 'INPUT', data_type: 'number', order_index: 2 },
            { key: 'tong_so', category: 'INPUT', data_type: 'number', order_index: 3 },
            { key: 'tong_ds', category: 'INPUT', data_type: 'currency', order_index: 4 }
        ],
        dynamicResult: {
            values: { tong_chi_tieu: 1_000_000, tong_mess: 10, tong_so: 2, tong_ds: 5_000_000 }
        }
    });

    assert.match(message, /Giá mess: <b>100\.000 đ<\/b> \| Giá số: <b>500\.000 đ<\/b>/);
});

test('ADS daily summary shows unit cost per mess and per phone number', () => {
    const message = buildTelesaleDailyTeamSummary({
        dateStr: '22/10/2026',
        reportSlot: '18h',
        summaryTemplate: 'BY_SERVICE',
        teamTotals: { tong_ds: 0 },
        dynamicTotals: {
            tong_chi_tieu: 1_136_045,
            tong_mess: 27,
            tong_so: 9,
            tong_ds: 0
        },
        byService: {
            'Cổng': {
                totals: {
                    tong_chi_tieu: 1_136_045,
                    tong_mess: 27,
                    tong_so: 9,
                    tong_ds: 0
                }
            }
        }
    });

    assert.match(message, /Giá mess: <b>42\.076 đ<\/b>/);
    assert.match(message, /Giá số: <b>126\.227 đ<\/b>/);
});

test('ADS monthly summary shows cumulative unit cost per mess and per phone number', () => {
    const message = buildMonthlyTeamSummaryByProjectMessage({
        fromDate: '2026-10-01',
        toDate: '2026-10-22',
        summaryData: {
            employees: [{
                employeeName: 'Nguyễn Văn A',
                projects: [{ projectName: 'US', chiTieu: 1_000_000, mess: 10, so: 2, doanhSo: 5_000_000 }],
                totals: { chiTieu: 1_000_000, mess: 10, so: 2, doanhSo: 5_000_000 }
            }],
            teamTotals: { chiTieu: 1_000_000, mess: 10, so: 2, doanhSo: 5_000_000 }
        }
    });

    assert.match(message, /Giá mess: <b>100\.000 đ<\/b>/);
    assert.match(message, /Giá số: <b>500\.000 đ<\/b>/);
});
