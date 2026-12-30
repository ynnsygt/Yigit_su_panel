const roundMoney = (value) => {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    const rounded = Math.round((Math.abs(num) + Number.EPSILON) * 100) / 100;
    const result = num < 0 ? -rounded : rounded;
    return Object.is(result, -0) ? 0 : result;
};

module.exports = { roundMoney };
