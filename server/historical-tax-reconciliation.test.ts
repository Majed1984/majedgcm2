import { describe, expect, it } from 'vitest';
import { encodeTlvTag, decodeZatcaPhase2Tlv } from './modules/zatca/zatca-qr-tlv.service';
import { encodeZatcaTlvTag, decodeZatcaTlvQrCode } from './lib/zatcaProvider';
import { ZatcaUblBuilderService } from './modules/zatca/zatca-ubl-builder.service';

describe('historical branch tax reconciliation', () => {
  it.each([127, 128, 129, 130, 255])('uses an unsigned single-byte QR length for %i UTF-8 bytes', (length) => {
    const value = Buffer.alloc(length, 65);
    const expected = Buffer.concat([Buffer.from([1, length]), value, Buffer.from([2, 1, 66])]);
    for (const encode of [encodeTlvTag, encodeZatcaTlvTag]) {
      expect(Buffer.concat([encode(1, value), encode(2, 'B')])).toEqual(expected);
    }
    expect(decodeZatcaPhase2Tlv(expected.toString('base64'))[1]).toEqual(value);
    expect(decodeZatcaTlvQrCode(expected.toString('base64'))[2]).toBe('B');
  });

  it('counts Arabic UTF-8 bytes and rejects oversized values and invalid tags', () => {
    const value = 'ع'.repeat(100);
    expect(encodeTlvTag(1, value)[1]).toBe(200);
    for (const encode of [encodeTlvTag, encodeZatcaTlvTag]) {
      expect(() => encode(1, 'ع'.repeat(128))).toThrow(/255/);
      for (const tag of [0, -1, 256, 1.5, NaN]) expect(() => encode(tag, 'x')).toThrow(/tag/i);
    }
  });

  it.each([[1], [1, 3, 65], [1, 1, 65, 1, 1, 66]])('rejects truncated or ambiguous QR input %j', (...bytes) => {
    const encoded = Buffer.from(bytes).toString('base64');
    expect(() => decodeZatcaPhase2Tlv(encoded)).toThrow();
    expect(() => decodeZatcaTlvQrCode(encoded)).toThrow();
  });

  const params = {
    uuid: 'historical-tax-reconciliation', code: 'INV-RECONCILE', issueDate: '2026-12-05',
    seller: { name: 'Al-Khobar & Yanbu', vatNumber: '300000000000003' },
    buyer: { name: 'Client <Engineering>', vatNumber: '311111111111113' },
  };

  it('uses the same authoritative discounted line net for XML, VAT and header totals', () => {
    const { xml } = ZatcaUblBuilderService.buildInvoiceXml({ ...params,
      lines: [{ id: '1', name: 'Services & Supply', quantity: 10, unitPrice: 100, lineExtensionAmount: 900, taxAmount: 135 }],
      baseAmount: 900, vatAmount: 135, totalWithVat: 1035,
    });
    expect(xml).toContain('<cbc:PayableAmount currencyID="SAR">1035.00</cbc:PayableAmount>');
    expect(xml).toContain('Services &amp; Supply');
    expect(xml).not.toContain('&amp;amp;');
    expect(xml).toContain('<cbc:Amount currencyID="SAR">100.00</cbc:Amount>');
    expect(() => ZatcaUblBuilderService.buildInvoiceXml({ ...params, lines: [{ id: '1', name: 'Bad tax', quantity: 1, unitPrice: 100, taxAmount: 50 }] })).toThrow(/line tax/);
    expect(() => ZatcaUblBuilderService.buildInvoiceXml({ ...params,
      lines: [{ id: '1', name: 'Services', quantity: 10, unitPrice: 100, lineExtensionAmount: 900 }],
      baseAmount: 1000, vatAmount: 150, totalWithVat: 1150,
    })).toThrow(/BR-CO-10/);
  });
});
