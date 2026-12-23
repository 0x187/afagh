// ESLint flat config for the React SPA.
// CI (.github/workflows/ci.yml, frontend-react job) runs `npm run lint`;
// this config is what makes that gate real instead of failing on a
// missing script.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // The ported codebase intentionally uses `any` at API boundaries
      // (server payloads are validated by shape, not by static types);
      // keep it visible as a warning instead of blocking CI on a
      // repo-wide typing sweep.
      '@typescript-eslint/no-explicit-any': 'warn',
      // ~60 ported pages sync server data into editable local drafts
      // inside an effect. That pattern works but can cascade renders;
      // keep it as a warning until those pages move to keyed state /
      // derived state in a dedicated refactor wave.
      'react-hooks/set-state-in-effect': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
);
