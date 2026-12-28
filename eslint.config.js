import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', '.worktrees/**', '.xp-gate/**', 'web/dist/**', 'web/node_modules/**', 'scripts/ccn-*.cjs', 'scripts/cognitive-baseline.cjs', 'scripts/enumerate-tracked.cjs'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
);
