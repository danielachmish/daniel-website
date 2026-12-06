-- מספר וואטסאפ (phone_number_id) יכול להיות מחובר לעסק אחד בלבד
CREATE UNIQUE INDEX IF NOT EXISTS businesses_wa_phone_number_id_uq ON businesses ((settings->>'waPhoneNumberId')) WHERE settings->>'waPhoneNumberId' IS NOT NULL;
