const test = require('node:test');
const assert = require('node:assert/strict');
const customersRoutes = require('../routes/customers');
const { startTestServer } = require('./helpers/testServer');

const existingId = '507f1f77bcf86cd799439011';
const createdId = '507f1f77bcf86cd799439012';

const createCustomerModel = ({ duplicate = false, capturedQueries = [] } = {}) => {
  const saved = [];
  function Customer(data) {
    Object.assign(this, data);
    this._id = createdId;
  }
  Customer.prototype.save = async function save() {
    saved.push(this);
    return this;
  };
  Customer.findOne = async (query) => {
    capturedQueries.push(query);
    if (!duplicate) return null;
    return { _id: existingId, name: 'Mevcut', phone: '05550000000' };
  };
  Customer.find = () => ({ sort: async () => [] });
  Customer.findById = async (id) => ({ _id: id, name: 'Mevcut', phone: '05550000000' });
  Customer.findByIdAndUpdate = async (id, update) => ({ _id: id, ...update });
  return { Customer, saved };
};

const withClient = async (Customer, run) => {
  const router = customersRoutes({ Customer });
  const server = await startTestServer('/api/customers', router);
  try {
    await run(server.baseUrl);
  } finally {
    await server.close();
  }
};

test('POST /api/customers rejects a formatted duplicate phone with 409', async () => {
  const queries = [];
  const { Customer, saved } = createCustomerModel({ duplicate: true, capturedQueries: queries });

  await withClient(Customer, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Yeni Müşteri', phone: '+90 (555) 000 00 00' })
    });
    const body = await res.json();

    assert.equal(res.status, 409);
    assert.equal(body.error, 'Bu telefon numarası ile kayıtlı müşteri bulunmaktadır.');
  });

  assert.equal(saved.length, 0);
  assert.equal(queries[0].phoneNormalized, '5550000000');
});

test('POST /api/customers stores the normalized phone for future checks', async () => {
  const { Customer, saved } = createCustomerModel();

  await withClient(Customer, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Yeni Müşteri', phone: '0555 000 00 00' })
    });
    assert.equal(res.status, 200);
  });

  assert.equal(saved.length, 1);
  assert.equal(saved[0].phone, '0555 000 00 00');
  assert.equal(saved[0].phoneNormalized, '5550000000');
});

test('POST /api/customers rejects a phone without any digits', async () => {
  const { Customer, saved } = createCustomerModel();

  await withClient(Customer, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Yeni Müşteri', phone: 'telefon yok' })
    });
    const body = await res.json();

    assert.equal(res.status, 400);
    assert.match(body.error, /rakam içermelidir/);
  });

  assert.equal(saved.length, 0);
});

test('PUT /api/customers/:id excludes the customer itself and rejects duplicates', async () => {
  const queries = [];
  const { Customer } = createCustomerModel({ duplicate: true, capturedQueries: queries });

  await withClient(Customer, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/${existingId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '0555 000 00 00' })
    });
    const body = await res.json();

    assert.equal(res.status, 409);
    assert.match(body.error, /telefon numarası/);
  });

  assert.equal(queries[0]._id.$ne, existingId);
  assert.equal(queries[0].phoneNormalized, '5550000000');
});
