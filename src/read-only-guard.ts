const LEADING_WHITESPACE_PARENTHESES_AND_COMMENTS =
  /^(?:[\s(]|\/\*(?!M?!)[\s\S]*?\*\/|--(?=\s)[^\n]*|#[^\n]*)*/;
const READ_STATEMENT = /^(?:SELECT|SHOW|DESCRIBE|DESC|EXPLAIN|WITH)\b/i;
// Digits may precede the keyword because of versioned comments such as /*!50000OUTFILE*/.
const SERVER_FILE_WRITE = /(?<![a-z_$])(?:OUTFILE|DUMPFILE)(?![\w$])/i;

/**
 * Rejects what the read-only session does not stop by itself: statements that switch the
 * session back to read-write, and SELECT ... INTO OUTFILE/DUMPFILE.
 */
export function assertReadOnlyStatement(sql: string): void {
  // Stripping and matching stay separate: in a single regex, backtracking could stretch a
  // comment over a write statement up to a later SELECT.
  const statement = sql.replace(LEADING_WHITESPACE_PARENTHESES_AND_COMMENTS, "");

  if (!READ_STATEMENT.test(statement)) {
    throw new Error("Read-only mode: only SELECT, SHOW, DESCRIBE, EXPLAIN, and WITH queries are allowed.");
  }
  if (SERVER_FILE_WRITE.test(statement)) {
    throw new Error("Read-only mode: INTO OUTFILE and INTO DUMPFILE are not allowed.");
  }
}
