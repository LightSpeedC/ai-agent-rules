import '../tools/40_test/sandbox.ts';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { findLeftovers, findSuspects, fromPsls, type Proc } from '../tools/80_ops/claude-hooks/check-leftover-processes.ts';

// 課題 i261111-06: Stop フックで、このセッションが起こした tail・grep・見張りの powershell が残っていれば知らせる。
// このセッションの本体 (claude-code の claude.exe) の子孫だけを見る。フック自身と、その子孫は数えない。
const p = (ProcessId: number, ParentProcessId: number, Name: string, CommandLine = Name): Proc => ({ ProcessId, ParentProcessId, Name, CommandLine });

const base: Proc[] = [
	p(1, 0, 'Claude.exe', 'Claude.exe'),
	p(10, 1, 'claude.exe', 'C:/x/claude-code/claude.exe'), // このセッションの本体
	p(11, 10, 'bash.exe'),
	p(12, 11, 'aichat.exe', 'aichat.exe wait :x: -p 8787 -r public'),
	p(20, 10, 'bash.exe'),
	p(21, 20, 'node.exe', 'node hook.ts'), // フック自身
	p(22, 21, 'powershell.exe', 'powershell -Command "Get-CimInstance Win32_Process"'),
	p(30, 1, 'claude.exe', 'C:/x/claude-code/claude.exe'), // 別のセッション
	p(31, 30, 'tail.exe', 'tail -F other.log'),
];

// ai-agent-tools の psls --json (依頼 #1934、i261111-08) の出力を Proc にする。CIM の代わり。
// 1 要素は pid ・ ppid ・ name ・ exe ・ creation (JST の ISO 8601) ・ cmdline ・ memBytes で、取れない値は null
describe('fromPsls (psls --json の出力を Proc にする)', () => {
	test('pid・ppid・name・cmdline を Proc の名前に直し、creation を UTC のエポックからのミリ秒にする', () => {
		const json = JSON.stringify([{ pid: 10, ppid: 1, name: 'claude.exe', exe: 'C:\\x\\claude.exe', creation: '2026-11-15T09:00:00+09:00', cmdline: 'claude.exe --x', memBytes: 5 }]);
		assert.deepEqual(fromPsls(json), [{ ProcessId: 10, ParentProcessId: 1, Name: 'claude.exe', CommandLine: 'claude.exe --x', Created: Date.parse('2026-11-15T00:00:00Z') }]);
	});

	test('取れない値 (null) は、CommandLine は null、Created は無しにする', () => {
		const json = JSON.stringify([{ pid: 4, ppid: 0, name: 'System', exe: null, creation: null, cmdline: null, memBytes: null }]);
		const [proc] = fromPsls(json);
		assert.equal(proc.CommandLine, null);
		assert.equal(proc.Created, undefined);
	});

	test('読んだ Proc で、findSuspects が動く (起動時刻の比べ方が合う)', () => {
		const json = JSON.stringify([
			{ pid: 1, ppid: 0, name: 'Claude.exe', exe: null, creation: '2026-11-15T08:00:00+09:00', cmdline: 'Claude.exe', memBytes: 1 },
			{ pid: 10, ppid: 1, name: 'claude.exe', exe: null, creation: '2026-11-15T09:00:00+09:00', cmdline: 'C:/x/claude-code/claude.exe', memBytes: 1 },
			{ pid: 21, ppid: 10, name: 'node.exe', exe: null, creation: '2026-11-15T09:30:00+09:00', cmdline: 'node hook.ts', memBytes: 1 },
			{ pid: 50, ppid: 997, name: 'tail.exe', exe: null, creation: '2026-11-15T09:10:00+09:00', cmdline: 'tail -f a.log', memBytes: 1 },
			{ pid: 51, ppid: 997, name: 'tail.exe', exe: null, creation: '2026-11-15T08:30:00+09:00', cmdline: 'tail -f b.log', memBytes: 1 },
		]);
		assert.deepEqual(findSuspects(fromPsls(json), 21).map((x) => x.ProcessId), [50]);
	});
});

describe('findLeftovers (残ったプロセスを拾う)', () => {
	test('残りが無ければ空', () => {
		assert.deepEqual(findLeftovers(base, 21), []);
	});

	test('このセッションの tail・grep を拾う', () => {
		const list = [...base, p(13, 11, 'tail.exe', 'tail -F out.log'), p(14, 11, 'grep.exe', 'grep --line-buffered x')];
		assert.deepEqual(findLeftovers(list, 21).map((x) => x.ProcessId), [13, 14]);
	});

	test('本体の子孫でも、--line-buffered の付かない grep は拾わない (425-A)', () => {
		const list = [...base, p(18, 11, 'grep.exe', 'grep -E "a|b" x.log'), p(19, 11, 'grep.exe', 'grep --line-buffered x')];
		assert.deepEqual(findLeftovers(list, 21).map((x) => x.ProcessId), [19]);
	});

	test('見張りの形の powershell を拾い、そうでない powershell は拾わない', () => {
		const list = [...base, p(15, 11, 'powershell.exe', 'powershell -c "while ($true) { Start-Sleep 5 }"'), p(16, 11, 'pwsh.exe', 'pwsh -c "Get-Content a.log -Wait"'), p(17, 11, 'powershell.exe', 'powershell -c "Get-ChildItem"')];
		assert.deepEqual(findLeftovers(list, 21).map((x) => x.ProcessId), [15, 16]);
	});

	test('フック自身の子孫と、別のセッションの tail は拾わない', () => {
		const list = [...base, p(23, 21, 'tail.exe', 'tail -F x')];
		assert.deepEqual(findLeftovers(list, 21), []);
	});

	// Git Bash で背面に回すと、間の bash が先に終わり、残った tail は親のいない孤児になる (11/11 に実測)。
	// コマンド行にこのセッションの ID (作業フォルダ …/<セッション ID>/tasks/) があれば、このセッションのものとみなす
	test('親のいない孤児でも、コマンド行にこのセッションの ID があれば拾う', () => {
		const list = [...base, p(40, 999, 'tail.exe', 'tail -F C:/t/claude/sess-123/tasks/a.output'), p(41, 998, 'tail.exe', 'tail -F C:/t/claude/sess-999/tasks/b.output')];
		assert.deepEqual(findLeftovers(list, 21, 'sess-123').map((x) => x.ProcessId), [40]);
	});

	test('本体が見つからなければ空', () => {
		assert.deepEqual(findLeftovers([p(5, 0, 'bash.exe'), p(6, 5, 'tail.exe')], 6), []);
	});
});

// 決定 421-A: #1940 の事象。背面の tail のコマンド行にセッション ID が無く、親もいないため拾えなかった。
// 親のいない見張りのうち、このセッションの本体より後に起きたものを「このセッションのものかもしれない」として拾う
describe('findSuspects (このセッションのものかもしれない孤児を拾う)', () => {
	const t = (proc: Proc, Created: number): Proc => ({ ...proc, Created });
	const timed: Proc[] = base.map((proc) => t(proc, proc.ProcessId === 10 ? 1000 : 500));

	test('本体より後に起きた、親のいない tail を拾う', () => {
		const list = [...timed, t(p(50, 997, 'tail.exe', 'tail -f a.log'), 2000)];
		assert.deepEqual(findSuspects(list, 21).map((x) => x.ProcessId), [50]);
	});

	test('本体より前に起きた孤児は拾わない', () => {
		const list = [...timed, t(p(51, 997, 'tail.exe', 'tail -f a.log'), 900)];
		assert.deepEqual(findSuspects(list, 21), []);
	});

	test('親が生きている見張り (別のセッションの子) は拾わない', () => {
		const list = [...timed, t(p(52, 30, 'tail.exe', 'tail -f a.log'), 2000)];
		assert.deepEqual(findSuspects(list, 21), []);
	});

	// 11/14 に、パイプの途中の tail -1 (別のセッションのもの) を拾った。見張りの tail は -f・-F・--follow を付ける
	test('-f の付かない tail は拾わない', () => {
		const list = [...timed, t(p(55, 997, 'tail.exe', '"C:\\Program Files\\Git\\usr\\bin\\tail.exe" -1'), 2000), t(p(56, 997, 'tail.exe', 'tail --follow=name a.log'), 2000)];
		assert.deepEqual(findSuspects(list, 21).map((x) => x.ProcessId), [56]);
	});

	// 決定 425-A (課題 i261114-04): 11/14 に、別のセッションがパイプの途中で使った grep を 2 回拾った。
	// 見張りの grep は、tail -f の出力をすぐ流すために --line-buffered を付ける。使い捨ての grep は付けない
	test('--line-buffered の付かない grep は拾わない', () => {
		const list = [
			...timed,
			t(p(57, 997, 'grep.exe', '"C:\\Program Files\\Git\\usr\\bin\\grep.exe" -E "?|^===|#1923"'), 2000),
			t(p(58, 997, 'grep.exe', 'grep --line-buffered -E "error|warn"'), 2000),
		];
		assert.deepEqual(findSuspects(list, 21).map((x) => x.ProcessId), [58]);
	});

	test('見張りでない孤児は拾わない', () => {
		const list = [...timed, t(p(53, 997, 'node.exe', 'node server.js'), 2000)];
		assert.deepEqual(findSuspects(list, 21), []);
	});

	test('findLeftovers で拾ったものは重ねない', () => {
		const list = [...timed, t(p(54, 997, 'tail.exe', 'tail -F C:/t/claude/sess-123/tasks/a.output'), 2000)];
		assert.deepEqual(findSuspects(list, 21, 'sess-123'), []);
	});
});
