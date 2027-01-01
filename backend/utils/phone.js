const normalizePhone = (value) => {
    const raw = String(value ?? '').trim();
    let digits = raw.replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('0')) {
        digits = digits.slice(1);
    } else if (digits.length === 12 && digits.startsWith('90')) {
        digits = digits.slice(2);
    }
    return digits;
};

module.exports = { normalizePhone };
