import test from 'node:test';
import assert from 'node:assert/strict';
import { cmToMm, mmToCm, readOrder, readOrderSearch } from '../src/order-validation.js';

test('cm/mm conversion preserves three cm decimals and rejects overflow or excess precision', () => {
  for (const [cm, mm] of [
    ['0.001', '0.01'],
    ['10', '100.00'],
    ['12.345', '123.45'],
    ['999.999', '9999.99'],
  ]) {
    assert.equal(cmToMm(cm), mm);
    assert.equal(Number(mmToCm(mm)), Number(cm));
  }
  for (const invalid of ['0', '-1', '1000', '1.2345', 'NaN', '1e2', null]) {
    assert.throws(
      () => cmToMm(invalid),
      (error) => error.status === 400,
    );
  }
});

test('order validation supports saved addresses or a new address and rejects incomplete inputs', () => {
  const body = {
    customerId: 'c1',
    address: { line: 'Test address', recipientName: 'Test User', phone: '+852 1234 5678' },
    package: { name: 'Books' },
  };
  const parsed = readOrder(body);
  assert.equal(parsed.customerId, 'C1');
  assert.equal(parsed.parcel.lengthMm, '100.00');
  assert.equal(parsed.parcel.weightKg, '1.00');
  assert.equal(
    readOrder({ ...body, address: undefined, addressId: '00000000-0000-0000-0000-000000000001' })
      .address,
    null,
  );
  for (const input of [
    null,
    { ...body, customerId: 'A1' },
    { ...body, address: { ...body.address, phone: '123' } },
    { ...body, package: { name: 'Books', weightKg: '1.234' } },
  ]) {
    assert.throws(
      () => readOrder(input),
      (error) => error.status === 400,
    );
  }
});

test('search accepts bigint IDs without number rounding and restricts role-specific fields', () => {
  assert.equal(readOrderSearch({ q: '9223372036854775807' }, 1).value, '9223372036854775807');
  assert.equal(readOrderSearch({ field: 'driverId', q: 's10' }, 3).value, 'S10');
  for (const [query, role] of [
    [{ field: 'customerId', q: 'C2' }, 1],
    [{ field: 'driverId' }, 2],
    [{ q: '9223372036854775808' }, 3],
    [{ q: '1 OR 1=1' }, 3],
    [{ q: ['1', '2'] }, 3],
  ]) {
    assert.throws(
      () => readOrderSearch(query, role),
      (error) => error.status === 400,
    );
  }
});
