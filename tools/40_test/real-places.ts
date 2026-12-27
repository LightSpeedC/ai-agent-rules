// 試験の前後で、本物の置き場が変わっていないかを比べる (課題 i261227-01)。run-tests.ps1 が呼ぶ。
// 使い方: node real-places.ts save <控えのファイル> ／ node real-places.ts compare <控えのファイル>
// 終了コード: 0 = 変わっていない (知らせだけのときも)、1 = 変わった、2 = 引数の誤り
// 設定には API キーの平文が、リンク先には利用者名が入りうるので、控えにも表示にも、ハッシュと名前だけを使う。
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

export type Places = { settings: string; skills: string; projects: string; jsonl: string; denyLogs: string };
export type Snapshot = { settings: string | null; skills: string[]; jsonl: string[]; denyLogs: string[] };

function realPlaces(): Places {
	const repo = resolve(import.meta.dirname, '../..');
	const claude = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
	return {
		settings: join(claude, 'settings.json'),
		skills: join(claude, 'skills'),
		projects: join(claude, 'projects'),
		jsonl: join(repo, 'etc/history/jsonl'),
		denyLogs: join(repo, 'etc/english-deny-logs'),
	};
}

const hash = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const names = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);

export function snapshot(p: Places): Snapshot {
	return {
		settings: existsSync(p.settings) ? hash(readFileSync(p.settings)) : null,
		skills: names(p.skills).map((name) => {
			const path = join(p.skills, name);
			return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ? `${name} -> ${hash(readlinkSync(path))}` : name;
		}),
		jsonl: names(p.jsonl),
		denyLogs: names(p.denyLogs),
	};
}

export function compare(before: Snapshot, after: Snapshot, p: Places): { failures: string[]; notes: string[] } {
	const failures: string[] = [];
	const notes: string[] = [];
	if (before.settings !== after.settings) failures.push('settings.json の中身が変わった');

	const skills = [...before.skills.filter((s) => !after.skills.includes(s)), ...after.skills.filter((s) => !before.skills.includes(s))];
	if (skills.length > 0) failures.push(`skills が変わった: ${[...new Set(skills.map((s) => s.split(' -> ')[0]))].join(', ')}`);

	// 動いているセッションのフックも写す。元のログがあれば、試験のせいにしない
	const sources = new Set(names(p.projects).flatMap((dir) => (statSync(join(p.projects, dir), { throwIfNoEntry: false })?.isDirectory() ? names(join(p.projects, dir)) : [])));
	const added = after.jsonl.filter((name) => !before.jsonl.includes(name) && !sources.has(name));
	// Antigravity のフックは「<会話の ID>-<元の名前>」で写し、元は別の置き場にある
	const antigravity = added.filter((name) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-/i.test(name));
	if (antigravity.length > 0) notes.push(`etc/history/jsonl に、Antigravity の形の写しが ${antigravity.length} 件増えた`);
	const orphans = added.filter((name) => !antigravity.includes(name));
	if (orphans.length > 0) failures.push(`etc/history/jsonl に、元のログが無い写しが増えた: ${orphans.join(', ')}`);

	const denied = after.denyLogs.filter((name) => !before.denyLogs.includes(name)).length;
	if (denied > 0) notes.push(`etc/english-deny-logs に ${denied} 件増えた (動いているセッションの分かもしれない)`);
	return { failures, notes };
}

function main(args: string[]): number {
	const [mode, file] = args;
	if ((mode !== 'save' && mode !== 'compare') || !file || args.length !== 2) {
		console.error('使い方: node real-places.ts save|compare <控えのファイル>');
		return 2;
	}
	const places = realPlaces();
	if (mode === 'save') {
		writeFileSync(file, JSON.stringify(snapshot(places)));
		return 0;
	}
	const { failures, notes } = compare(JSON.parse(readFileSync(file, 'utf8')) as Snapshot, snapshot(places), places);
	for (const note of notes) console.log(`💡 ${note}`);
	for (const failure of failures) console.log(`❌ ${failure}`);
	if (failures.length > 0) console.log('試験の間に、利用者やほかのセッションが変えた分かもしれない。心当たりが無ければ、試験を疑う');
	else console.log('✅ 本物の設定・skills・会話ログの写しは、試験の前後で変わっていない');
	return failures.length > 0 ? 1 : 0;
}

// 試験が import しただけでは動かさない
const isMain = (import.meta as { main?: boolean }).main ?? basename(process.argv[1] ?? '') === 'real-places.ts';
if (isMain) {
	try {
		process.exitCode = main(process.argv.slice(2));
	} catch (e) {
		// 例外の文にはホームのパスが入るので、種類だけを出す
		console.error(`❌ 途中で止まった (${(e as NodeJS.ErrnoException).code ?? (e as Error).name})`);
		process.exitCode = 1;
	}
}
