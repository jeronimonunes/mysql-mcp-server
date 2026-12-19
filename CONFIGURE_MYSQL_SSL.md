# Enabling SSL/TLS on MySQL connections

Services that connect to MySQL over the network without encryption let anyone on the path read the queries and the
results. To fix it, **each service has to be configured to use TLS**. Recent MySQL servers already accept TLS 1.2 and
1.3, so usually nothing changes on the server.

As long as TLS is not required on the server, you can migrate one service at a time, and the others keep working.

Services that reach MySQL through an SSH tunnel, or that run on the same machine, don't need this change.

## Step by step

1. Save the server's CA certificate, `ca.pem`, on the service's machine. It lets the service confirm it is talking to
   the right server. It is not secret, but the service needs read permission on it.
2. Test the connection from that machine, as shown below.
3. Change the service's configuration for its [language or driver](#configuration-by-language) and restart it.
4. [Confirm](#confirm-it-worked) that the connection is encrypted.

Host, port, user and password stay the same.

## Testing the connection

With the official `mysql` client installed on the service's machine:

```bash
mysql -h HOST -P 3306 -u USER -p --ssl-mode=VERIFY_CA --ssl-ca=/path/ca.pem -e "SHOW STATUS LIKE 'Ssl_cipher'"
```

If a cipher name shows up, such as `TLS_AES_128_GCM_SHA256`, the connection used TLS.

## Configuration by language

Replace `/path/ca.pem` with the location of the file. The goal is always the same: use TLS and validate the server's
certificate against `ca.pem` (`VERIFY_CA` mode).

### Node.js (`mysql2`)

```js
const fs = require("node:fs");
const mysql = require("mysql2/promise");

const pool = mysql.createPool({
  // host, user, password, database...
  ssl: { ca: fs.readFileSync("/path/ca.pem") },
});
```

### Java (JDBC, MySQL Connector/J)

Java reads the certificate from a truststore. Create one from `ca.pem`:

```bash
keytool -importcert -noprompt -alias mysql-ca -file ca.pem -keystore mysql-truststore.p12 -storetype PKCS12 -storepass TRUSTSTORE_PASSWORD
```

Then add the parameters to the URL, on a single line:

```text
jdbc:mysql://HOST:3306/DATABASE?sslMode=VERIFY_CA&trustCertificateKeyStoreUrl=file:/path/mysql-truststore.p12&trustCertificateKeyStoreType=PKCS12&trustCertificateKeyStorePassword=TRUSTSTORE_PASSWORD&fallbackToSystemTrustStore=false
```

`fallbackToSystemTrustStore=false` makes Java trust only this certificate, not any public authority.

### Python

```python
# mysql-connector-python
mysql.connector.connect(..., ssl_ca="/path/ca.pem", ssl_verify_cert=True)

# PyMySQL
pymysql.connect(..., ssl_ca="/path/ca.pem", ssl_verify_cert=True)
```

### .NET (`MySqlConnector` or `MySql.Data`)

Add to the connection string:

```text
SslMode=VerifyCA;SslCa=/path/ca.pem
```

### PHP (PDO)

**PHP is a special case.** Besides `ca.pem`, it requires the host name to match the name in the certificate. The
certificate MySQL generates automatically doesn't include the host name, so the connection fails with
`Cannot connect to MySQL using SSL`.

The complete fix is to replace the server's certificate with one that has the right name. Until then, this
configuration encrypts the connection but **does not confirm the server's identity**:

```php
new PDO($dsn, $user, $password, [
    PDO::MYSQL_ATTR_SSL_CA => "/path/ca.pem",
    PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT => false,
]);
```

### Other drivers

Look for the "SSL CA" and "verify CA" options in the driver's documentation.

## Confirm it worked

Run this query **over the service's own connection**:

```sql
SHOW STATUS LIKE 'Ssl_cipher';
```

- **With a value:** the connection is encrypted.
- **Empty:** the connection still has no TLS, and the configuration was not applied.

## Common problems

| Symptom                                                                           | Likely cause                                 | What to do                                                    |
|-----------------------------------------------------------------------------------|----------------------------------------------|---------------------------------------------------------------|
| `self-signed certificate in certificate chain`                                    | `ca.pem` was not given to the driver         | Check the CA option and the file path                         |
| `certificate signature failure`, `invalid padding` or `Signature does not match`  | `ca.pem` belongs to another server           | Get the right file                                            |
| `Hostname/IP does not match certificate's altnames`                               | The driver also checks the host name         | Use `VERIFY_CA` mode, not `VERIFY_IDENTITY` or `VerifyFull`   |
| Empty `Ssl_cipher`                                                                | The service still uses the old configuration | Restart the service and check that it reads the new settings  |

Don't fix certificate errors by turning verification off (`rejectUnauthorized: false`, `sslMode=REQUIRED` and the
like). Traffic would still be encrypted, but the service would accept any server pretending to be yours.

## When every service is done

Only after every service uses TLS can TLS be made mandatory on the server (`require_secure_transport=ON`) without
breaking any of them.
