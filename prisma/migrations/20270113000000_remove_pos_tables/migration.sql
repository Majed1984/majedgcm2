-- M61: Safely remove legacy Point of Sale (POS) tables
-- Point of Sale was removed on purpose on 2026-12-30.
-- Fail closed with exact per-table row counts if any POS table still contains data
-- so a populated database is never wiped silently.

DO $$
DECLARE
  v_schema TEXT := current_schema();
  v_pos_session_count BIGINT := 0;
  v_pos_sale_count BIGINT := 0;
  v_pos_sale_item_count BIGINT := 0;
  v_pos_payment_count BIGINT := 0;
BEGIN
  IF to_regclass(format('%I.%I', v_schema, 'PosSession')) IS NOT NULL THEN
    EXECUTE format('SELECT COUNT(*) FROM %I.%I', v_schema, 'PosSession') INTO v_pos_session_count;
  END IF;

  IF to_regclass(format('%I.%I', v_schema, 'PosSale')) IS NOT NULL THEN
    EXECUTE format('SELECT COUNT(*) FROM %I.%I', v_schema, 'PosSale') INTO v_pos_sale_count;
  END IF;

  IF to_regclass(format('%I.%I', v_schema, 'PosSaleItem')) IS NOT NULL THEN
    EXECUTE format('SELECT COUNT(*) FROM %I.%I', v_schema, 'PosSaleItem') INTO v_pos_sale_item_count;
  END IF;

  IF to_regclass(format('%I.%I', v_schema, 'PosPayment')) IS NOT NULL THEN
    EXECUTE format('SELECT COUNT(*) FROM %I.%I', v_schema, 'PosPayment') INTO v_pos_payment_count;
  END IF;

  IF (v_pos_session_count + v_pos_sale_count + v_pos_sale_item_count + v_pos_payment_count) > 0 THEN
    RAISE EXCEPTION
      'Cannot drop Point of Sale tables because non-empty data exists: PosSession=%, PosSale=%, PosSaleItem=%, PosPayment=%. Archive or migrate POS records before applying M61.',
      v_pos_session_count,
      v_pos_sale_count,
      v_pos_sale_item_count,
      v_pos_payment_count;
  END IF;
END $$;

-- Drop in foreign-key dependency order (PosPayment & PosSaleItem -> PosSale -> PosSession).
-- Note: refundCreditNoteId and invoiceId reside on PosSale itself and are removed with the table.
DROP TABLE IF EXISTS "PosPayment";
DROP TABLE IF EXISTS "PosSaleItem";
DROP TABLE IF EXISTS "PosSale";
DROP TABLE IF EXISTS "PosSession";
