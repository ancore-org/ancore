/* global jest */
const path = require('path');

/** @type {import('jest').Config} */
module.exports = {
  // `turbo run test` runs every package concurrently; cap workers to avoid
  // oversubscribing the machine under parallel package test runs.
  maxWorkers: 2,
  // Resolve jest-environment-jsdom from the monorepo workspace so @testing-library/react
  // can render host App components without duplicating devDependencies.
  testEnvironment: require.resolve('jest-environment-jsdom', {
    paths: [__dirname, path.resolve(__dirname, '../mobile-wallet')],
  }),
  transform: {
    '^.+\\.[jt]sx?$': [
      'babel-jest',
      {
        configFile: path.resolve(__dirname, 'babel.config.js'),
      },
    ],
  },
  transformIgnorePatterns: [
    'node_modules/(?!(\\.pnpm/((jest-)?react-native|@react-native|@react-navigation|@walletconnect|@reown|@ancore)[^/]*/node_modules/)?((jest-)?react-native|@react-native(-[^/]+)?|@react-navigation|@walletconnect|@reown|@ancore)/)',
  ],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  moduleNameMapper: {
    '^@ancore/mobile-wallet$': '<rootDir>/../mobile-wallet/src/index.ts',
    '^@ancore/(.+)$': '<rootDir>/../../packages/$1/src',
  },
  testMatch: ['**/__tests__/**/*.test.[jt]s?(x)'],
  testPathIgnorePatterns: ['/node_modules/', '/android/', '/ios/', '/e2e/'],
};
