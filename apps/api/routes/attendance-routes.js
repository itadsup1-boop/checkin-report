export function registerAttendanceRoutes({ app, pool, getAdminAuthContext, syncAllTimekeepSheets }) {
    // =====================================
    // SPRINT 2: Check-in Management APIs
    // =====================================
    
    // Lấy danh sách check-in, filter theo ngày và user và group
    app.get('/api/admin/checkins', async (req, res) => {
        try {
            const { isSuperAdmin, allowedGroupIds } = await getAdminAuthContext(req);
            const { date, user_id, group_id } = req.query;
            let query = `
                SELECT c.*, u.full_name, u.role, u.telegram_id, g.group_name, g.telegram_group_id
                FROM tk_check_ins c
                LEFT JOIN employees u ON c.user_id = u.id
                LEFT JOIN telegram_groups g ON c.group_id = g.id
                WHERE 1=1
            `;
            const params = [];
    
            if (group_id && group_id !== 'ALL') {
                if (!isSuperAdmin && !allowedGroupIds.includes(group_id)) {
                    return res.status(403).json({ error: 'Bạn không có quyền xem điểm danh nhóm này' });
                }
                params.push(group_id);
                query += ` AND (g.telegram_group_id = $${params.length} OR g.id::text = $${params.length})`;
            } else if (!isSuperAdmin) {
                params.push(allowedGroupIds);
                query += ` AND (g.telegram_group_id = ANY($${params.length}) OR g.id::text = ANY($${params.length}))`;
            }
    
            if (date) {
                params.push(date);
                query += ` AND c.date = $${params.length}`;
            }
            if (user_id) {
                params.push(user_id);
                query += ` AND c.user_id = $${params.length}`;
            }
    
            query += ` ORDER BY c.check_in_time DESC`;
    
            const result = await pool.query(query, params);
            res.json(result.rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
    
    async function loadAuthorizedCheckin(req, checkinId) {
        const { isSuperAdmin, allowedGroupIds } = await getAdminAuthContext(req);
        const existingRes = await pool.query(
            `SELECT c.*, g.telegram_group_id
             FROM tk_check_ins c
             LEFT JOIN telegram_groups g ON c.group_id = g.id
             WHERE c.id = $1
             LIMIT 1`,
            [checkinId]
        );
        const existing = existingRes.rows[0];
        if (!existing) return { errorStatus: 404, error: 'Không tìm thấy lượt chấm công này' };
        if (!isSuperAdmin) {
            const allowed = allowedGroupIds.includes(String(existing.telegram_group_id || ''))
                || allowedGroupIds.includes(String(existing.group_id || ''));
            if (!allowed) return { errorStatus: 403, error: 'Bạn không có quyền thao tác chấm công của nhóm này' };
        }
        return { existing };
    }

    // Admin sửa giờ check-in, check-out, nhân viên, trạng thái hoặc công
    app.put('/api/admin/checkins/:id', async (req, res) => {
        try {
            const { existing, errorStatus, error } = await loadAuthorizedCheckin(req, req.params.id);
            if (error) return res.status(errorStatus).json({ error });

            const {
                user_id,
                check_in_time,
                status,
                checkout_time,
                checkout_status,
                work_credit,
                admin_note
            } = req.body || {};

            const hasCheckoutTime = Object.prototype.hasOwnProperty.call(req.body || {}, 'checkout_time');
            const nextCheckoutTime = hasCheckoutTime
                ? (checkout_time ? new Date(checkout_time).toISOString() : null)
                : existing.checkout_time;
            const nextCheckoutStatus = hasCheckoutTime
                ? (nextCheckoutTime ? (checkout_status || existing.checkout_status || 'APPROVED') : null)
                : (checkout_status !== undefined ? checkout_status : existing.checkout_status);
            const clearCheckoutMedia = hasCheckoutTime && !nextCheckoutTime;
            const nextUserId = user_id || existing.user_id;
            const nextCheckinTime = check_in_time ? new Date(check_in_time).toISOString() : existing.check_in_time;
            const nextWorkCredit = work_credit !== undefined && work_credit !== '' && work_credit !== null
                ? Number(work_credit)
                : existing.work_credit;

            const updated = await pool.query(
                `UPDATE tk_check_ins
                 SET user_id = $1,
                     check_in_time = $2,
                     status = $3,
                     checkout_time = $4,
                     checkout_status = $5,
                     checkout_media_file_id = CASE WHEN $6 THEN NULL ELSE checkout_media_file_id END,
                     checkout_penalty_amount = CASE WHEN $6 THEN 0 ELSE checkout_penalty_amount END,
                     work_credit = $7,
                     admin_note = $8
                 WHERE id = $9
                 RETURNING *`,
                [
                    nextUserId,
                    nextCheckinTime,
                    status || existing.status || 'APPROVED',
                    nextCheckoutTime,
                    nextCheckoutStatus,
                    clearCheckoutMedia,
                    nextWorkCredit,
                    admin_note !== undefined ? (admin_note || 'Admin chỉnh sửa') : existing.admin_note,
                    req.params.id
                ]
            );
            syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
            res.json({ success: true, data: updated.rows[0] });
        } catch (error) {
            if (error?.code === '23505') {
                return res.status(409).json({ error: 'Nhân viên được chọn đã có lượt chấm công trong ngày này.' });
            }
            res.status(500).json({ error: error.message });
        }
    });

    // Admin xóa lượt check-in / check-out chấm công
    app.delete('/api/admin/checkins/:id', async (req, res) => {
        try {
            const { errorStatus, error } = await loadAuthorizedCheckin(req, req.params.id);
            if (error) return res.status(errorStatus).json({ error });

            await pool.query('DELETE FROM tk_check_ins WHERE id = $1', [req.params.id]);
            syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
            res.json({ success: true, deleted_id: req.params.id });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    // Admin thêm check-in / check-out thủ công
    app.post('/api/admin/checkins', async (req, res) => {
        try {
            const { user_id, group_id, date, check_in_time, checkout_time, status, admin_note } = req.body || {};
            const nextCheckoutTime = checkout_time ? new Date(checkout_time).toISOString() : null;
            const result = await pool.query(
                `INSERT INTO tk_check_ins (user_id, group_id, date, check_in_time, checkout_time, checkout_status, video_file_id, status, admin_note)
                 VALUES ($1, $2, $3, $4, $5, $6, 'manual', $7, $8) RETURNING *`,
                [
                    user_id,
                    group_id,
                    date,
                    check_in_time,
                    nextCheckoutTime,
                    nextCheckoutTime ? 'APPROVED' : null,
                    status || 'APPROVED',
                    admin_note || 'Admin nhập tay'
                ]
            );
            syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
            res.json({ success: true, data: result.rows[0] });
        } catch (error) {
            if (error?.code === '23505') {
                return res.status(409).json({ error: 'Nhân viên này đã có lượt chấm công trong ngày.' });
            }
            res.status(500).json({ error: error.message });
        }
    });
}
