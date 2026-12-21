// PreToolUse（matcher mcp__ccd_session__start_session）: worktree の置き場を決めているプロジェクトで、置き場の外に worktree を作る起動を止める（課題 i261221-01）。
// 置き場は環境変数 AI_AGENT_WORKTREE_DIR（例 _wt。プロジェクトの .claude/settings.json の env で指定する）。指定が無い・本体の外を指すなら何もしない。
// use_worktree: true の起動は、アプリが .claude/worktrees/ に作るため止める。置き場に先に git worktree add して、その場所を cwd に渡す。
// 入力が読めなければ通す（セッションを止めない）。
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

type Input = {
	tool_name?: string;
	cwd?: string;
	tool_input?: {
		initiation?: string;
		use_worktree?: boolean;
		cwd?: string;
		prompt?: string;
		proposal_id?: string;
		target?: string;
		name?: string;
	};
};

const TOOL = 'mcp__ccd_session__start_session';

// ~ を開き、subst・ジャンクションを実体に直す。無いフォルダは、ある親まで直す
function real(path: string): string {
	const full = resolve(path.replace(/^~(?=$|[\\/])/, homedir()));
	try {
		return realpathSync.native(full);
	} catch {
		const parent = dirname(full);
		return parent === full ? full : join(real(parent), relative(parent, full));
	}
}

// dir が base の中（base そのものを含む）か。Windows は大小を区別しない
function isInside(base: string, dir: string): boolean {
	const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
	const rel = relative(fold(base), fold(dir));
	return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

// 親へたどって最初の .git がファイルなら、worktree の中
function inWorktree(cwd: string): boolean {
	for (let dir = resolve(cwd); ; dir = dirname(dir)) {
		try {
			return statSync(join(dir, '.git')).isFile();
		} catch {
			if (dirname(dir) === dir) return false;
		}
	}
}

// プロジェクトの本体のフォルダ。呼び元が worktree の中なら、置き場より上を本体とする
function projectRoot(path: string, dir: string): string {
	const slashed = path.replace(/\\/g, '/');
	const markers = ['/.claude/worktrees/', ...(isAbsolute(dir) ? [] : [`/${dir}/`])];
	for (const marker of markers) {
		const at = slashed.toLowerCase().indexOf(marker.toLowerCase());
		if (at >= 0) return resolve(slashed.slice(0, at));
	}
	return path;
}

function check(input: Input, dirSetting: string): string | null {
	const tool = input.tool_input;
	if (input.tool_name !== TOOL || !tool) return null;
	if (tool.target === 'cloud' || tool.target === 'ssh') return null;
	// 提案カードを始めるだけ（中身が見えない）と、題だけで聞く offer（この時点では直しようが無い）は通す
	if (tool.proposal_id ? tool.prompt === undefined && tool.use_worktree === undefined : tool.initiation === 'offer' && tool.prompt === undefined) return null;
	const base = process.env.CLAUDE_PROJECT_DIR || input.cwd;
	if (!base) return null;
	const dir = dirSetting.replace(/\\/g, '/').replace(/\/+$/, '');
	const root = projectRoot(real(base), dir);
	const wtRoot = real(resolve(root, dir));
	if (!isInside(root, wtRoot)) return null;
	const here = input.cwd ? real(input.cwd) : undefined;
	const target = tool.cwd ? real(tool.cwd) : here;
	// 別のプロジェクトを指す起動は、このプロジェクトの決まりの外
	if (tool.cwd && target && !isInside(root, target)) return null;
	const creates = tool.use_worktree === true || (tool.use_worktree === undefined && !!here && inWorktree(here));
	// .claude/worktrees/ の下で動く起動も、置き場の外
	const outside = !!target && isInside(join(root, '.claude', 'worktrees'), target);
	if (!creates && !outside) return null;
	const path = join(wtRoot, tool.name || '<子の名前>');
	return `このプロジェクトの worktree の置き場は ${dir}/ です（AI_AGENT_WORKTREE_DIR）。この起動は置き場の外に worktree を作るか使います。` +
		`先に git worktree add "${path}" -b <エージェント名を含むブランチ名> で作り、start_session は context: fresh、use_worktree: false、cwd: ${path} で呼んでください。` +
		'cwd を渡せるのは initiation が user_asked のときだけです。own_initiative では cwd を渡さず use_worktree: false にし、子に置き場へ作って移らせます。' +
		'context: fork は use_worktree と cwd を指定できないので、fresh にします。';
}

async function main() {
	const dirSetting = process.env.AI_AGENT_WORKTREE_DIR?.trim();
	if (!dirSetting) return;
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
	const reason = check(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Input, dirSetting);
	if (reason === null) return;
	console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
}

await main().catch(() => {});
