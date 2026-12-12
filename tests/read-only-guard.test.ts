import { describe, expect, test } from "@jest/globals";
import { assertReadOnlyStatement } from "../src/read-only-guard";

const STATEMENT_NOT_ALLOWED = /only SELECT, SHOW, DESCRIBE, EXPLAIN, and WITH/;
const FILE_WRITE_NOT_ALLOWED = /INTO OUTFILE and INTO DUMPFILE are not allowed/;

describe("assertReadOnlyStatement", () => {
  test.each([
    "SELECT 1",
    "select 1",
    "SHOW TABLES",
    "DESCRIBE users",
    "DESC users",
    "EXPLAIN SELECT 1",
    "WITH x AS (SELECT 1) SELECT * FROM x",
    "(SELECT 1) UNION (SELECT 2)",
    "  \n\t SELECT 1",
    "/* comment */ SELECT 1",
    "-- comment\nSELECT 1",
    "# comment\nSELECT 1",
    "/* a */ -- b\n # c\n ((SELECT 1))",
  ])("accepts the read statement %j", (sql) => {
    expect(() => assertReadOnlyStatement(sql)).not.toThrow();
  });

  test.each([
    "INSERT INTO t VALUES (1)",
    "UPDATE t SET a = 1",
    "DELETE FROM t",
    "REPLACE INTO t VALUES (1)",
    "DROP TABLE t",
    "CREATE TABLE t (a INT)",
    "ALTER TABLE t ADD b INT",
    "TRUNCATE t",
    "CALL some_procedure()",
    "SET SESSION TRANSACTION READ WRITE",
    "START TRANSACTION READ WRITE",
    "SELECTED",
    "",
    "-- SELECT 1",
  ])("rejects %j", (sql) => {
    expect(() => assertReadOnlyStatement(sql)).toThrow(STATEMENT_NOT_ALLOWED);
  });

  test.each([
    "/* SELECT */ DELETE FROM t",
    "/* a */ DELETE FROM t /* b */ SELECT",
    "-- SELECT 1\nDELETE FROM t",
    "# SELECT 1\nDELETE FROM t",
    "--SELECT 1\nDELETE FROM t",
    "/*!50000 DELETE FROM t */",
    "/*! SET SESSION TRANSACTION READ WRITE */",
    "/*M! DELETE FROM t */",
    "/*!50000 DELETE FROM t WHERE id IN ( */ SELECT 1 /*!50000 ) */",
    "/*M! DELETE FROM t WHERE id IN ( */ SELECT 1 /*M! ) */",
  ])("rejects the write disguised with comments %j", (sql) => {
    expect(() => assertReadOnlyStatement(sql)).toThrow(STATEMENT_NOT_ALLOWED);
  });

  test.each([
    "SELECT 1 INTO OUTFILE '/tmp/x'",
    "select 1 into dumpfile '/tmp/x'",
    "SELECT 1 INTO/**/OUTFILE '/tmp/x'",
    "SELECT 1 INTO /*!50000OUTFILE*/ '/tmp/x'",
    "WITH x AS (SELECT 1) SELECT * FROM x INTO OUTFILE '/tmp/x'",
  ])("rejects the server file write %j", (sql) => {
    expect(() => assertReadOnlyStatement(sql)).toThrow(FILE_WRITE_NOT_ALLOWED);
  });

  test.each(["SELECT outfile_path FROM t", "SELECT my_outfile FROM t", "SELECT dumpfiles FROM t"])(
    "accepts identifiers that merely contain a file write keyword: %j",
    (sql) => {
      expect(() => assertReadOnlyStatement(sql)).not.toThrow();
    }
  );
});
