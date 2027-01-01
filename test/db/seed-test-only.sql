-- Solo para pruebas de integracion locales/CI. Nunca ejecutar en Supabase.
INSERT INTO wallet.topup_providers (code, name, provider_type_id, active)
SELECT 'SANDBOX_HMAC', 'Sandbox HMAC (solo tests)', pt.id, true
FROM wallet.topup_provider_types pt
WHERE pt.code = 'PAYMENT_GATEWAY'
ON CONFLICT (code) DO UPDATE SET active = true;

INSERT INTO geo.addresses (city_id, line1, lat, lng)
SELECT c.id, 'Fixture Tegucigalpa Centro', 14.099600, -87.192100
FROM geo.cities c
WHERE NOT EXISTS (SELECT 1 FROM geo.addresses)
LIMIT 1;
