const { app } = require('@azure/functions');
const { neon } = require('@neondatabase/serverless');

function getUserId(request) {
  const header = request.headers.get('x-ms-client-principal');
  if (!header) return null;
  try {
    const principal = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    return principal.userId || null;
  } catch (e) {
    return null;
  }
}

app.http('habits', {
  methods: ['GET', 'POST'],
  authLevel: 'anonymous',
  route: 'habits',
  handler: async (request, context) => {
    const userId = getUserId(request);
    if (!userId) {
      return { status: 401, jsonBody: { error: 'Not authenticated' } };
    }

    const sql = neon(process.env.DATABASE_URL);

    await sql`
      CREATE TABLE IF NOT EXISTS user_habits (
        user_id    TEXT PRIMARY KEY,
        habits     JSONB NOT NULL DEFAULT '[]',
        deleted    JSONB NOT NULL DEFAULT '[]',
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `;
    // Safe no-op if column already exists (upgrades old schema)
    await sql`ALTER TABLE user_habits ADD COLUMN IF NOT EXISTS deleted JSONB NOT NULL DEFAULT '[]'`;

    if (request.method === 'GET') {
      const rows = await sql`
        SELECT habits, deleted FROM user_habits WHERE user_id = ${userId}
      `;
      const habits  = rows.length > 0 ? rows[0].habits  : [];
      const deleted = rows.length > 0 ? rows[0].deleted : [];
      return { jsonBody: { habits, deleted } };
    }

    if (request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch (e) { body = {}; }
      const { habits, deleted = [] } = body || {};
      if (!Array.isArray(habits)) {
        return { status: 400, jsonBody: { error: 'Invalid habits data' } };
      }
      await sql`
        INSERT INTO user_habits (user_id, habits, deleted, updated_at)
        VALUES (${userId}, ${JSON.stringify(habits)}::jsonb, ${JSON.stringify(deleted)}::jsonb, NOW())
        ON CONFLICT (user_id) DO UPDATE
          SET habits = EXCLUDED.habits, deleted = EXCLUDED.deleted, updated_at = NOW()
      `;
      return { jsonBody: { ok: true } };
    }

    return { status: 405, jsonBody: { error: 'Method not allowed' } };
  }
});
