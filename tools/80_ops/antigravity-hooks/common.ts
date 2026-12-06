// Antigravity (Gemini) フック用の共通入出力ヘルパー。
// node でも bun でも動くよう、標準モジュールだけで書く。
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface AntigravityToolCall {
	name?: string;
	args?: Record<string, unknown>;
}

export interface AntigravityHookInput {
	conversationId?: string;
	workspacePaths?: string[];
	transcriptPath?: string;
	artifactDirectoryPath?: string;
	modelName?: string;
	lastUserInput?: string;
	stepIdx?: number;
	toolCall?: AntigravityToolCall;
}

export type HookDecision = 'allow' | 'deny' | 'ask';

export interface AntigravityHookOutput {
	decision: HookDecision;
	reason?: string;
}

/**
 * stdin から JSON ペイロードを読み取る。
 * パース失敗時や空入力時は null を返し、フックがセッションを止めないようにする（フェイルセーフ）。
 */
export async function readHookInput(): Promise<AntigravityHookInput | null> {
	try {
		const chunks: Buffer[] = [];
		for await (const chunk of process.stdin) {
			chunks.push(chunk as Buffer);
		}
		const raw = Buffer.concat(chunks).toString('utf8').trim();
		if (!raw) return null;
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed === 'object') {
			return parsed as AntigravityHookInput;
		}
		return null;
	} catch {
		return null;
	}
}

export function respond(decision: HookDecision, reason?: string): void {
	const out: AntigravityHookOutput = { decision };
	if (reason !== undefined && reason !== '') {
		out.reason = reason;
	}
	console.log(JSON.stringify(out));
}

export function allow(reason?: string): void {
	respond('allow', reason);
}

export function deny(reason: string): void {
	respond('deny', reason);
}

export function ask(reason: string): void {
	respond('ask', reason);
}

/**
 * エラーメッセージ等にユーザープロファイル配下のパスが含まれないよう ~ に置換する。
 */
export function masked(text: string): string {
	return text.split(homedir()).join('~');
}

/**
 * プロジェクトの基底ディレクトリ（.git がある親、またはワークスペースルート）を解決する。
 */
export function findBase(workspacePaths?: string[], fallbackCwd: string = process.cwd()): string | null {
	const candidate = workspacePaths?.[0] || fallbackCwd;
	if (!candidate) return null;

	if (existsSync(candidate) && statSync(candidate).isDirectory()) {
		for (let dir = candidate; ; ) {
			if (existsSync(join(dir, '.git'))) return dir;
			const parent = dirname(dir);
			if (parent === dir) break;
			dir = parent;
		}
	}
	return candidate;
}
