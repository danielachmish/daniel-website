import '../scripts/env';
process.env.DATABASE_URL = process.env.DATABASE_TEST_URL || process.env.DATABASE_URL;
process.env.DATABASE_ADMIN_URL = process.env.DATABASE_TEST_ADMIN_URL || process.env.DATABASE_ADMIN_URL;
