import test from 'node:test';
import assert from 'node:assert/strict';
import {
    evaluateMarketingCheckin,
    isMarketingCheckoutEligible,
    isCheckoutTrigger,
    formatMarketingCheckinReply,
    formatMarketingCheckoutReply,
    formatMissedCheckoutNotification,
    formatMonthlyStatsBlock,
    MARKETING_PENALTIES,
    isMarketingPolicy,
    resolveMarketingCheckinDeadlines
} from '../domain/marketing-attendance-rules.js';

test('isMarketingPolicy nhận diện đúng policy MARKETING', () => {
    assert.equal(isMarketingPolicy('MARKETING'), true);
    assert.equal(isMarketingPolicy('marketing'), true);
    assert.equal(isMarketingPolicy('CLINIC'), false);
    assert.equal(isMarketingPolicy(null), false);
});

test('evaluateMarketingCheckin: check-in trước hoặc đúng 08:30:00 là đúng giờ (công 1.0, phạt 0đ)', () => {
    const res1 = evaluateMarketingCheckin('08:15:20');
    assert.equal(res1.isLate, false);
    assert.equal(res1.penalty, 0);
    assert.equal(res1.workCredit, 1.0);
    assert.equal(res1.status, 'DUNG_GIO');

    const res2 = evaluateMarketingCheckin('08:30:00');
    assert.equal(res2.isLate, false);
    assert.equal(res2.penalty, 0);
    assert.equal(res2.workCredit, 1.0);
    assert.equal(res2.status, 'DUNG_GIO');
});

test('evaluateMarketingCheckin: check-in từ 08:30:01 đến 09:30:00 là đi muộn (phạt 50.000đ, công 1.0)', () => {
    const res1 = evaluateMarketingCheckin('08:30:01');
    assert.equal(res1.isLate, true);
    assert.equal(res1.penalty, 50000);
    assert.equal(res1.workCredit, 1.0);
    assert.equal(res1.status, 'MUON_DUOI_60P');

    const res2 = evaluateMarketingCheckin('09:15:00');
    assert.equal(res2.isLate, true);
    assert.equal(res2.penalty, 50000);
    assert.equal(res2.workCredit, 1.0);

    const res3 = evaluateMarketingCheckin('09:30:00');
    assert.equal(res3.isLate, true);
    assert.equal(res3.penalty, 50000);
    assert.equal(res3.workCredit, 1.0);
});

test('evaluateMarketingCheckin: check-in sau 09:30:00 (muộn > 60 phút) phạt 50.000đ và trừ 1/2 ngày công (công 0.5)', () => {
    const res1 = evaluateMarketingCheckin('09:30:01');
    assert.equal(res1.isLate, true);
    assert.equal(res1.penalty, 50000);
    assert.equal(res1.workCredit, 0.5);
    assert.equal(res1.status, 'MUON_TREN_60P');

    const res2 = evaluateMarketingCheckin('10:45:00');
    assert.equal(res2.isLate, true);
    assert.equal(res2.penalty, 50000);
    assert.equal(res2.workCredit, 0.5);
    assert.match(res2.reason, /Trừ 1\/2 ngày công/);
});

test('isMarketingCheckoutEligible: chỉ cho phép check-out sau 18:30:00', () => {
    assert.equal(isMarketingCheckoutEligible('17:45:00'), false);
    assert.equal(isMarketingCheckoutEligible('18:29:59'), false);
    assert.equal(isMarketingCheckoutEligible('18:30:00'), true);
    assert.equal(isMarketingCheckoutEligible('18:45:30'), true);
    assert.equal(isMarketingCheckoutEligible('20:00:00'), true);
});

test('isCheckoutTrigger: nhận diện từ khoá #checkout, /checkout, checkout', () => {
    assert.equal(isCheckoutTrigger('#checkout'), true);
    assert.equal(isCheckoutTrigger('Nguyễn Văn A #checkout'), true);
    assert.equal(isCheckoutTrigger('/checkout'), true);
    assert.equal(isCheckoutTrigger('em check out nha'), true);
    assert.equal(isCheckoutTrigger('Trâm check out.'), true);
    assert.equal(isCheckoutTrigger('checkout!'), true);
    assert.equal(isCheckoutTrigger('em check in sang nay'), false);
    assert.equal(isCheckoutTrigger(''), false);
});

test('formatMarketingCheckinReply: định dạng tin nhắn đúng giờ và đi muộn', () => {
    const onTimeMsg = formatMarketingCheckinReply({
        fullName: 'Lê Thuỳ Linh',
        role: 'Marketing',
        timeStr: '08:25 - 24/09/2026',
        evaluation: { isLate: false, penalty: 0, workCredit: 1.0 }
    });
    assert.match(onTimeMsg, /CHECK-IN HỢP LỆ – MARKETING/);
    assert.match(onTimeMsg, /Lê Thuỳ Linh/);
    assert.match(onTimeMsg, /Đúng giờ/);

    const lateMsg = formatMarketingCheckinReply({
        fullName: 'Hoàng Văn Nam',
        role: 'Marketing',
        timeStr: '09:40 - 24/09/2026',
        evaluation: { isLate: true, penalty: 50000, workCredit: 0.5, reason: 'Đi muộn quá 60 phút' }
    });
    assert.match(lateMsg, /GHI NHẬN ĐI MUỘN – MARKETING/);
    assert.match(lateMsg, /50\.000đ/);
    assert.match(lateMsg, /Trừ 1\/2 ngày công/);
});

test('formatMarketingCheckoutReply: định dạng tin nhắn check-out thành công', () => {
    const msg = formatMarketingCheckoutReply({
        fullName: 'Lê Thuỳ Linh',
        role: 'Marketing',
        timeStr: '18:45 - 24/09/2026'
    });
    assert.match(msg, /CHECK-OUT THÀNH CÔNG – MARKETING/);
    assert.match(msg, /18:45 - 24\/09\/2026/);
});

test('formatMissedCheckoutNotification: tổng hợp danh sách phạt 20.000đ', () => {
    const msg = formatMissedCheckoutNotification({
        dateFormatted: '24/09/2026',
        employees: [
            { fullName: 'Nguyễn Văn A' },
            { fullName: 'Trần Thị B' }
        ]
    });
    assert.match(msg, /THÔNG BÁO QUÊN CHECK-OUT/);
    assert.match(msg, /Nguyễn Văn A — phạt 20\.000đ/);
    assert.match(msg, /40\.000đ/);
    assert.equal(MARKETING_PENALTIES.MISSED_CHECKOUT, 20000);
});

test('evaluateMarketingCheckin: check-in Chủ Nhật trước hoặc đúng 09:00:00 là đúng giờ (công 1.0, phạt 0đ)', () => {
    const res = evaluateMarketingCheckin('08:39:45', { deadline: '09:00:00', lateCutoff: '10:00:00' });
    assert.strictEqual(res.isLate, false);
    assert.strictEqual(res.penalty, 0);
    assert.strictEqual(res.workCredit, 1.0);
    assert.strictEqual(res.status, 'DUNG_GIO');
});

test('evaluateMarketingCheckin: check-in Chủ Nhật từ 09:00:01 đến 10:00:00 là đi muộn (phạt 50.000đ, công 1.0)', () => {
    const res = evaluateMarketingCheckin('09:15:00', { deadline: '09:00:00', lateCutoff: '10:00:00' });
    assert.strictEqual(res.isLate, true);
    assert.strictEqual(res.penalty, 50000);
    assert.strictEqual(res.workCredit, 1.0);
    assert.strictEqual(res.status, 'MUON_DUOI_60P');
});

test('evaluateMarketingCheckin: check-in Chủ Nhật sau 10:00:00 là muộn > 60p (phạt 50.000đ, trừ 1/2 công)', () => {
    const res = evaluateMarketingCheckin('10:05:00', { deadline: '09:00:00', lateCutoff: '10:00:00' });
    assert.strictEqual(res.isLate, true);
    assert.strictEqual(res.penalty, 50000);
    assert.strictEqual(res.workCredit, 0.5);
    assert.strictEqual(res.status, 'MUON_TREN_60P');
});

test('formatMonthlyStatsBlock: định dạng đúng thống kê số lần đi muộn và tiền phạt trong tháng', () => {
    const statsBlock = formatMonthlyStatsBlock({
        lateCount: 2,
        penaltyCount: 3,
        totalPenaltyAmount: 70000
    }, '10/2026');

    assert.match(statsBlock, /Thống kê tháng 10\/2026:/);
    assert.match(statsBlock, /Số lần đi muộn: <b>2 lần<\/b>/);
    assert.match(statsBlock, /Số lần bị phạt: <b>3 lần<\/b>/);
    assert.match(statsBlock, /70\.000đ/);
});

test('formatMarketingCheckinReply: bao gồm khối thống kê tháng khi được cung cấp', () => {
    const msg = formatMarketingCheckinReply({
        fullName: 'Nguyễn Văn A',
        role: 'Marketing',
        timeStr: '08:30 - 07/10/2026',
        evaluation: { isLate: false, penalty: 0, workCredit: 1.0 },
        monthlyStats: { lateCount: 1, penaltyCount: 1, totalPenaltyAmount: 20000 },
        monthStr: '10/2026'
    });

    assert.match(msg, /CHECK-IN HỢP LỆ – MARKETING/);
    assert.match(msg, /Thống kê tháng 10\/2026:/);
    assert.match(msg, /Số lần đi muộn: <b>1 lần<\/b>/);
    assert.match(msg, /20\.000đ/);
});

test('resolveMarketingCheckinDeadlines: ca HALF_DAY_PM_WORK có mốc 13:30, ân hạn 5p thành 13:35, lateCutoff 14:30', () => {
    const res = resolveMarketingCheckinDeadlines({ shiftType: 'HALF_DAY_PM_WORK' });
    assert.strictEqual(res.baseDeadline, '13:30:00');
    assert.strictEqual(res.deadline, '13:35:00');
    assert.strictEqual(res.lateCutoff, '14:30:00');
    assert.strictEqual(res.defaultWorkCredit, 0.5);
    assert.strictEqual(res.isHalfDayPm, true);
});

test('evaluateMarketingCheckin: ca HALF_DAY_PM_WORK check-in 13:34:06 là đúng giờ (công 0.5, phạt 0đ)', () => {
    const deadlines = resolveMarketingCheckinDeadlines({ shiftType: 'HALF_DAY_PM_WORK' });
    const res = evaluateMarketingCheckin('13:34:06', {
        deadline: deadlines.deadline,
        lateCutoff: deadlines.lateCutoff,
        defaultWorkCredit: deadlines.defaultWorkCredit,
        isHalfDayPm: deadlines.isHalfDayPm
    });
    assert.strictEqual(res.isLate, false);
    assert.strictEqual(res.penalty, 0);
    assert.strictEqual(res.workCredit, 0.5);
    assert.strictEqual(res.status, 'DUNG_GIO');

    const reply = formatMarketingCheckinReply({
        fullName: 'Khánh Phương',
        role: 'Telesale (Ca chiều - 13:30)',
        timeStr: '13:34:06 - 20/10/2026',
        evaluation: res
    });
    assert.match(reply, /CHECK-IN HỢP LỆ – MARKETING/);
    assert.match(reply, /Khánh Phương/);
    assert.match(reply, /Đúng giờ \(Công 0\.5\)/);
});

test('evaluateMarketingCheckin: ca HALF_DAY_PM_WORK check-in sau 13:35 nhưng trước 14:30 là đi muộn <= 60p (công 0.5, phạt 50.000đ)', () => {
    const deadlines = resolveMarketingCheckinDeadlines({ shiftType: 'HALF_DAY_PM_WORK' });
    const res = evaluateMarketingCheckin('13:40:00', {
        deadline: deadlines.deadline,
        lateCutoff: deadlines.lateCutoff,
        defaultWorkCredit: deadlines.defaultWorkCredit,
        isHalfDayPm: deadlines.isHalfDayPm
    });
    assert.strictEqual(res.isLate, true);
    assert.strictEqual(res.penalty, 50000);
    assert.strictEqual(res.workCredit, 0.5);
    assert.strictEqual(res.status, 'MUON_DUOI_60P');

    const reply = formatMarketingCheckinReply({
        fullName: 'Khánh Phương',
        role: 'Telesale (Ca chiều - 13:30)',
        timeStr: '13:40:00 - 20/10/2026',
        evaluation: res
    });
    assert.match(reply, /GHI NHẬN ĐI MUỘN – MARKETING/);
    assert.match(reply, /Tính đủ 0\.5 công/);
});

test('evaluateMarketingCheckin: ca HALF_DAY_PM_WORK check-in sau 14:30 là đi muộn > 60p (trừ 1/2 công còn 0 công, phạt 50.000đ)', () => {
    const deadlines = resolveMarketingCheckinDeadlines({ shiftType: 'HALF_DAY_PM_WORK' });
    const res = evaluateMarketingCheckin('14:35:00', {
        deadline: deadlines.deadline,
        lateCutoff: deadlines.lateCutoff,
        defaultWorkCredit: deadlines.defaultWorkCredit,
        isHalfDayPm: deadlines.isHalfDayPm
    });
    assert.strictEqual(res.isLate, true);
    assert.strictEqual(res.penalty, 50000);
    assert.strictEqual(res.workCredit, 0);
    assert.strictEqual(res.status, 'MUON_TREN_60P');

    const reply = formatMarketingCheckinReply({
        fullName: 'Khánh Phương',
        role: 'Telesale (Ca chiều - 13:30)',
        timeStr: '14:35:00 - 20/10/2026',
        evaluation: res
    });
    assert.match(reply, /GHI NHẬN ĐI MUỘN – MARKETING/);
    assert.match(reply, /Trừ 1\/2 ngày công \(còn 0 công\)/);
});

test('resolveMarketingCheckinDeadlines: ca HALF_DAY_AM_WORK có mốc 08:30, ân hạn 5p thành 08:35, lateCutoff 09:30, defaultWorkCredit 0.5', () => {
    const res = resolveMarketingCheckinDeadlines({ shiftType: 'HALF_DAY_AM_WORK' });
    assert.strictEqual(res.baseDeadline, '08:30:00');
    assert.strictEqual(res.deadline, '08:35:00');
    assert.strictEqual(res.lateCutoff, '09:30:00');
    assert.strictEqual(res.defaultWorkCredit, 0.5);
    assert.strictEqual(res.isHalfDayAm, true);
});

test('evaluateMarketingCheckin: ca HALF_DAY_AM_WORK check-in 08:34 là đúng giờ (công 0.5, phạt 0đ)', () => {
    const deadlines = resolveMarketingCheckinDeadlines({ shiftType: 'HALF_DAY_AM_WORK' });
    const res = evaluateMarketingCheckin('08:34:00', {
        deadline: deadlines.deadline,
        lateCutoff: deadlines.lateCutoff,
        defaultWorkCredit: deadlines.defaultWorkCredit,
        isHalfDayAm: deadlines.isHalfDayAm
    });
    assert.strictEqual(res.isLate, false);
    assert.strictEqual(res.penalty, 0);
    assert.strictEqual(res.workCredit, 0.5);
    assert.strictEqual(res.status, 'DUNG_GIO');

    const reply = formatMarketingCheckinReply({
        fullName: 'Nguyễn Văn A',
        role: 'Marketing (Nửa ngày sáng)',
        timeStr: '08:34:00 - 20/10/2026',
        evaluation: res
    });
    assert.match(reply, /CHECK-IN HỢP LỆ – MARKETING/);
    assert.match(reply, /Đúng giờ \(Công 0\.5\)/);
});

test('evaluateMarketingCheckin: ca HALF_DAY_AM_WORK check-in 08:45 là đi muộn <= 60p (công 0.5, phạt 50.000đ)', () => {
    const deadlines = resolveMarketingCheckinDeadlines({ shiftType: 'HALF_DAY_AM_WORK' });
    const res = evaluateMarketingCheckin('08:45:00', {
        deadline: deadlines.deadline,
        lateCutoff: deadlines.lateCutoff,
        defaultWorkCredit: deadlines.defaultWorkCredit,
        isHalfDayAm: deadlines.isHalfDayAm
    });
    assert.strictEqual(res.isLate, true);
    assert.strictEqual(res.penalty, 50000);
    assert.strictEqual(res.workCredit, 0.5);
    assert.strictEqual(res.status, 'MUON_DUOI_60P');

    const reply = formatMarketingCheckinReply({
        fullName: 'Nguyễn Văn A',
        role: 'Marketing (Nửa ngày sáng)',
        timeStr: '08:45:00 - 20/10/2026',
        evaluation: res
    });
    assert.match(reply, /GHI NHẬN ĐI MUỘN – MARKETING/);
    assert.match(reply, /Tính đủ 0\.5 công/);
});


