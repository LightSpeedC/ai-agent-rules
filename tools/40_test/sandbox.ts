// 試験が本物の設定・記録に書かないよう、既定の置き場を tmp/ の下へ向ける (課題 i261227-01)。
// 使い方: 試験のファイルの最初の import に置く。子のプロセスも process.env を受け継ぐので、env を渡し忘れても本物に届かない。
// フックや道具に置き場の環境変数を増やしたら、下の一覧にも足す (tests/sandbox.test.ts が書き忘れを見つける)。
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

// 置き場を指す変数。フックの印と記録・~/.claude・選択肢の番号の記録
export const SANDBOX_DIRS = [
	'CLAUDE_CONFIG_DIR',
	'AI_AGENT_TOOLS_NUMBERS_DIR',
	'CLAUDE_ENGLISH_LOG_DIR',
	'CLAUDE_ENGLISH_MARK_DIR',
	'CLAUDE_HANDOFF_GUARD_DIR',
	'CLAUDE_HANDOFF_MARK_DIR',
	'CLAUDE_LEFTOVER_MARK_DIR',
	'CLAUDE_REPEAT_GUARD_DIR',
] as const;

// 無いことが既定の変数。親の環境にあると、本物のプロジェクトや Vault を指す
export const SANDBOX_UNSET = ['AI_AGENT_OBSIDIAN_VAULT', 'AI_AGENT_WORKTREE_DIR', 'CLAUDE_PROJECT_DIR'] as const;

// フォルダは、書くものが出たときに初めて作られる
export const SANDBOX = join(resolve(import.meta.dirname, '../..'), 'tmp', 'test-sandbox', String(process.pid));

for (const name of SANDBOX_DIRS) process.env[name] = join(SANDBOX, name);
for (const name of SANDBOX_UNSET) delete process.env[name];

process.on('exit', () => {
	try {
		rmSync(SANDBOX, { recursive: true, force: true });
	} catch {
		// 消せなくても、tmp/ の下に残るだけ
	}
});
