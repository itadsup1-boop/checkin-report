// Dùng ID Telegram để nhận diện nhóm bàn giao kể cả khi đổi tên.
export const HANDOVER_CHAT = '-5277999287';

export function isHandoverChat(id, routing) {
    return String(id) === HANDOVER_CHAT || Boolean(routing?.enabled && routing.uk_workflow === true
        && routing.handover_group_id === String(id));
}
