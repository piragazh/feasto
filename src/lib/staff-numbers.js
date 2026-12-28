/**
 * The number to offer a new member of staff: one more than the highest in use,
 * or 1001 where there are none (as posAssignStaffNumber). The server has the last
 * word: it refuses a number somebody already has (restaurantData).
 */
export function nextStaffNumber(staffList) {
    const used = (staffList || []).map(s => String(s?.staff_number ?? '').trim()).filter(n => /^\d{3,6}$/.test(n));
    if (!used.length) return '1001';
    const top = used.reduce((a, b) => (Number(b) > Number(a) ? b : a));
    return String(Number(top) + 1).padStart(top.length, '0').slice(0, 6);
}
