-- v67: thêm trạng thái PAUSED cho nhiệm vụ lặp hằng ngày — người giao "ngừng nhắc"
-- thì task chuyển PAUSED (cron đã lọc status='ACTIVE' nên tự ngừng nhắc), "nhắc lại"
-- chuyển về ACTIVE. Hủy hẳn vẫn là CANCELLED như cũ.
ALTER TABLE ai_management.tasks DROP CONSTRAINT IF EXISTS tasks_status_check;
ALTER TABLE ai_management.tasks ADD CONSTRAINT tasks_status_check
    CHECK (status IN ('ACTIVE', 'PAUSED', 'CANCELLED'));
