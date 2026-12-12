/** @type {import("jest").Config} */
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/tests/**/*.test.ts"],
  transform: {
    "^.+\\.ts$": ["@swc/jest", {jsc: {parser: {syntax: "typescript"}, target: "es2022"}}],
  },
  collectCoverageFrom: ["src/**/*.ts"],
};
