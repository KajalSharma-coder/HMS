const { describe, test } = require('node:test')
const assert = require('node:assert/strict')
const { resolveTestTarget, verifyConnectedTestDatabase } = require('../src/config/testTarget')
const { resolveMongoUri } = require('../src/config/db')

describe('Isolated MongoDB test target guard', () => {
  test('preserves isolated local hmsP7 replica-set URI support', () => {
    const target = resolveTestTarget({
      MONGODB_URI: 'mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7',
    })
    assert.equal(target.mode, 'local_replica')
    assert.equal(target.dbName, 'careflow_hms_phase7_test')
    assert.equal(target.isLocalReplicaSet, true)
  })

  test('fails closed when no test URI is configured', () => {
    assert.throws(() => resolveTestTarget({}), /Isolated test database is not configured/i)
  })

  test('rejects HMS_ATLAS_URI fallback in test runtime', () => {
    const oldNodeEnv = process.env.NODE_ENV
    const oldAtlas = process.env.HMS_ATLAS_URI
    const oldMongo = process.env.MONGODB_URI
    const oldTest = process.env.HMS_TEST_MONGODB_URI
    try {
      process.env.NODE_ENV = 'test'
      process.env.HMS_ATLAS_URI = 'mongodb+srv://kajaldixit2105_hms_user:secret@cluster0.rkjgdyf.mongodb.net/careflow_hms_dev'
      delete process.env.MONGODB_URI
      delete process.env.HMS_TEST_MONGODB_URI
      assert.throws(() => resolveMongoUri(), /Isolated test database is not configured/i)
    } finally {
      process.env.NODE_ENV = oldNodeEnv
      if (oldAtlas === undefined) delete process.env.HMS_ATLAS_URI; else process.env.HMS_ATLAS_URI = oldAtlas
      if (oldMongo === undefined) delete process.env.MONGODB_URI; else process.env.MONGODB_URI = oldMongo
      if (oldTest === undefined) delete process.env.HMS_TEST_MONGODB_URI; else process.env.HMS_TEST_MONGODB_URI = oldTest
    }
  })

  test('rejects development, production, or non-approved database names in HMS_TEST_MONGODB_URI', () => {
    for (const badDb of ['careflow_hms_dev', 'careflow_hms_prod', 'careflow_hms', 'admin', 'custom_db']) {
      assert.throws(
        () => resolveTestTarget({
          HMS_TEST_MONGODB_URI: `mongodb+srv://careflow_hms_test_user:secret@cluster0.rkjgdyf.mongodb.net/${badDb}?retryWrites=true`,
        }),
        /Refusing to run tests/i
      )
    }
  })

  test('rejects shared dev/admin usernames and missing credentials in HMS_TEST_MONGODB_URI', () => {
    assert.throws(
      () => resolveTestTarget({
        HMS_TEST_MONGODB_URI: 'mongodb+srv://kajaldixit2105_hms_user:secret@cluster0.rkjgdyf.mongodb.net/careflow_hms_test',
      }),
      /dedicated test database user/i
    )
    assert.throws(
      () => resolveTestTarget({
        HMS_TEST_MONGODB_URI: 'mongodb+srv://careflow_hms_test_user@cluster0.rkjgdyf.mongodb.net/careflow_hms_test',
      }),
      /dedicated restricted test database credentials/i
    )
    assert.throws(
      () => resolveTestTarget({
        HMS_TEST_MONGODB_URI: 'mongodb+srv://regular_user:secret@cluster0.rkjgdyf.mongodb.net/careflow_hms_test',
      }),
      /include "test"/i
    )
  })

  test('rejects insecure TLS parameters and ambiguous dual targets', () => {
    assert.throws(
      () => resolveTestTarget({
        HMS_TEST_MONGODB_URI: 'mongodb+srv://careflow_hms_test_user:secret@cluster0.rkjgdyf.mongodb.net/careflow_hms_test?tls=false',
      }),
      /TLS cannot be disabled/i
    )
    assert.throws(
      () => resolveTestTarget({
        HMS_TEST_MONGODB_URI: 'mongodb+srv://careflow_hms_test_user:secret@cluster0.rkjgdyf.mongodb.net/careflow_hms_test',
        MONGODB_URI: 'mongodb://127.0.0.1:27018/careflow_hms_phase7_test?replicaSet=hmsP7',
      }),
      /Ambiguous test database configuration/i
    )
  })

  test('accepts valid isolated HMS_TEST_MONGODB_URI even when HMS_ATLAS_URI is present', () => {
    const target = resolveTestTarget({
      HMS_ATLAS_URI: 'mongodb+srv://kajaldixit2105_hms_user:devpass@cluster0.rkjgdyf.mongodb.net/careflow_hms_dev',
      HMS_TEST_MONGODB_URI: 'mongodb+srv://careflow_hms_test_user:testpass@cluster0.rkjgdyf.mongodb.net/careflow_hms_test?retryWrites=true&w=majority',
    })
    assert.equal(target.mode, 'atlas_test')
    assert.equal(target.dbName, 'careflow_hms_test')
    assert.equal(target.username, 'careflow_hms_test_user')
  })

  test('rejects overly broad database roles on runtime connection verification', async () => {
    const fakeConn = {
      readyState: 1,
      name: 'careflow_hms_test',
      db: {
        admin: () => ({
          command: async (cmd) => {
            if (cmd.hello) return { setName: 'atlas-0', isWritablePrimary: true }
            if (cmd.connectionStatus) {
              return {
                authInfo: {
                  authenticatedUsers: [{ user: 'careflow_hms_test_user', db: 'admin' }],
                  authenticatedUserRoles: [{ role: 'readWriteAnyDatabase', db: 'admin' }],
                },
              }
            }
            return {}
          },
        }),
      },
    }
    await assert.rejects(
      () => verifyConnectedTestDatabase(fakeConn, { mode: 'atlas_test', dbName: 'careflow_hms_test', username: 'careflow_hms_test_user', isLocalReplicaSet: false }),
      /overly broad role/i
    )
  })
})
