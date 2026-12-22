const schemas = require('./schemas');
const { validateBody } = require('../middleware/validate');

module.exports = { schemas, validateBody };
