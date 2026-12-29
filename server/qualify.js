// The database is shared with other apps, so every table lives in the "ballot" schema. Names are
// qualified here because a pooled connection cannot rely on a session search_path.
const TABLE_REF = /\b(from|join|into|update|references|alter table|table if not exists)\s+(users|sessions|elections|candidates|voters|ballots|ledger|audit|notices|rate_limits)\b/gi;
export const qualify = (sql) => sql.replace(TABLE_REF, '$1 ballot.$2');
