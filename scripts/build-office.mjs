process.env.NEXT_PUBLIC_OFFICE = '1';
const { spawnSync } = await import('node:child_process');
const { status } = spawnSync(process.execPath, ['node_modules/next/dist/bin/next', 'build'], {
  stdio: 'inherit',
});
process.exit(status ?? 1);
