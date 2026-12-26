/* Линтер проекта: ищет реальные ошибки, стиль — предупреждениями.
   Запуск: npm run lint */
module.exports = [
  {
    ignores: [
      'node_modules/**',
      'galaxy-single.html',
      'art/**',
      'bg/**',
      'sprites/**'
    ]
  },
  {
    files: ['js/**/*.js', 'test/**/*.js', 'server/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        window: 'readonly',
        self: 'readonly',
        document: 'readonly',
        GEN: 'readonly',
        navigator: 'readonly',
        localStorage: 'readonly',
        Image: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        performance: 'readonly',
        module: 'writable',
        Buffer: 'readonly',
        require: 'readonly',
        process: 'readonly',
        console: 'readonly',
        __dirname: 'readonly',
        __filename: 'readonly',
        setTimeout: 'readonly',
        fetch: 'readonly',
        WebSocket: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        ResizeObserver: 'readonly',
        Path2D: 'readonly',
        URLSearchParams: 'readonly',
        location: 'readonly',
        I18N: 'readonly'
      }
    },
    rules: {
      // ошибки: то, что почти всегда баг
      'no-undef': 'error',
      'no-dupe-keys': 'error',
      'no-dupe-args': 'error',
      'no-duplicate-case': 'error',
      'no-unreachable': 'error',
      'no-redeclare': 'error',
      'no-obj-calls': 'error',
      'valid-typeof': 'error',
      'no-self-assign': 'error',
      'no-cond-assign': 'error',

      // предупреждения: стиль и потенциальные баги
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'eqeqeq': ['warn', 'smart'],
      'no-var': 'warn',
      'prefer-const': 'warn',
      'no-empty': ['warn', { allowEmptyCatch: false }],
      'no-fallthrough': 'warn',
      'no-shadow': 'warn'
    }
  }
];
