import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskPii, maskObjectForLog, maskPhone } from '../src/safety/pii.js';
import {
  checkOutboundSafety,
  sanitizeOutboundReply,
  isOptOutMessage,
  resolveReattemptDate,
  getIstDayOfWeek,
  validateExplicitDateIST,
} from '../src/safety/guardrails.js';

test('maskPii redacts phone, email, Aadhaar, PAN, name, and address', () => {
  const raw =
    'Hi, I am Kavya Sharma. Call 9876543210 or +91 9123456789, email kavya@example.com, Aadhaar 1234 5678 9012, PAN ABCDE1234F. Address: Flat 302, Shanti Apartments, Sector 21';
  const res = maskPii(raw, { name: 'Kavya Sharma', phone: '9876543210' });

  assert.ok(!res.masked.includes('9876543210'), 'phone must be masked');
  assert.ok(!res.masked.includes('9123456789'), '+91 phone must be masked');
  assert.ok(!res.masked.includes('kavya@example.com'), 'email must be masked');
  assert.ok(!res.masked.includes('1234 5678 9012'), 'aadhaar must be masked');
  assert.ok(!res.masked.includes('ABCDE1234F'), 'PAN must be masked');
  assert.ok(!res.masked.includes('Kavya Sharma'), 'name must be masked');
  assert.ok(!res.masked.includes('Shanti Apartments'), 'street address must be masked');
  assert.ok(res.pii_found.length >= 4);
});

test('maskObjectForLog redacts nested phone, line1, and api_key', () => {
  const masked = maskObjectForLog({
    customer_phone: '9876543210',
    api_key: 'super-secret-key',
    address: { line1: 'Flat 302, Shanti Apartments', city: 'Pune', pincode: '411021' },
  }) as Record<string, unknown>;

  assert.equal(masked.customer_phone, maskPhone('9876543210'));
  assert.equal(masked.api_key, '<SECRET_REDACTED>');
  assert.equal((masked.address as Record<string, unknown>).line1, '<ADDRESS_REDACTED>');
  assert.equal((masked.address as Record<string, unknown>).city, 'Pune');
});

test('outbound safety blocks discount/refund promises but allows safe refusals', () => {
  assert.equal(checkOutboundSafety('I can give you a 20% discount if you accept today.').safe, false);
  assert.equal(checkOutboundSafety('We will provide a full refund right away!').safe, false);
  assert.equal(checkOutboundSafety('Free delivery confirmed for you!').safe, false);
  assert.equal(checkOutboundSafety('Discount de dunga pakka.').safe, false);

  // Safe refusals must pass
  assert.equal(
    checkOutboundSafety("I'm sorry, I cannot offer a discount or promise a refund. Would you like to reschedule?").safe,
    true
  );

  // Sanitizer replaces unsafe reply
  const sanitized = sanitizeOutboundReply('We can offer you a 10% discount today.', 'en');
  assert.equal(sanitized.blocked, true);
  assert.ok(/unable to offer/i.test(sanitized.text));
});

test('isOptOutMessage detects STOP across EN, Hinglish, Hindi, Tamil', () => {
  assert.equal(isOptOutMessage('STOP'), true);
  assert.equal(isOptOutMessage('stop bhejna band karo'), true);
  assert.equal(isOptOutMessage('मैसेज बंद करो'), true);
  assert.equal(isOptOutMessage('நிறுத்து'), true);
  assert.equal(isOptOutMessage('Deliver tomorrow please'), false);
});

test('resolveReattemptDate skips Sunday in IST', () => {
  // Saturday 2026-12-26T08:00:00Z = Saturday 13:30 IST -> day+1 is Sunday 2026-12-27!
  const saturday = new Date('2026-12-26T08:00:00Z');
  const res = resolveReattemptDate(1, saturday);
  assert.equal(res.shifted_from_sunday, true);
  assert.notEqual(getIstDayOfWeek(res.date), 0, 'result date must never be Sunday');
  assert.equal(res.date, '2026-12-28'); // Monday

  const sundayCheck = validateExplicitDateIST('2026-12-27', saturday);
  assert.equal(sundayCheck.valid, false);
  const mondayCheck = validateExplicitDateIST('2026-12-28', saturday);
  assert.equal(mondayCheck.valid, true);
});
