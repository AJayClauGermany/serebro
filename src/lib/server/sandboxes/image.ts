// The container image an agent runs in, for sandboxes that start from one.

import crypto from 'node:crypto';
import type { HarnessPlugin, SandboxSpec } from '../plugins/api.ts';
import { q } from '../shell.ts';

/** Null when Serebro does not know how to install the agent in an image. */
export function dockerfile(harness: HarnessPlugin): string | null {
	if (!harness.install) return null;
	const steps = 'npm' in harness.install ? [`npm install -g ${harness.install.npm.join(' ')}`] : harness.install.run;
	return [
		`# ${harness.label}, for Serebro.`,
		'FROM node:22-bookworm-slim',
		'RUN apt-get update \\',
		' && apt-get install -y --no-install-recommends ca-certificates curl git less openssh-client procps python3 ripgrep \\',
		' && rm -rf /var/lib/apt/lists/*',
		...steps.map((s) => `RUN ${s}`),
		''
	].join('\n');
}

/** The tag changes with the recipe, so a changed recipe is built again. */
export function imageName(harness: HarnessPlugin, file: string) {
	return `serebro/${harness.id}:${crypto.createHash('sha256').update(file).digest('hex').slice(0, 10)}`;
}

/** The image to use: the one you named, or one built from a generated Dockerfile. */
export function chooseImage(spec: SandboxSpec): { image: string; dockerfile?: string; block?: string } {
	const own = spec.options.image?.trim();
	if (own) return { image: own };
	const file = dockerfile(spec.harness);
	if (!file)
		return {
			image: '',
			block: `Serebro has no recipe for an image with ${spec.harness.label}. Set "Image" to one that has \`${spec.harness.binary}\` installed.`
		};
	return { image: imageName(spec.harness, file), dockerfile: file };
}

export const IMAGE_OPTION = {
	id: 'image',
	label: 'Image',
	type: 'text' as const,
	default: '',
	placeholder: 'Built for you',
	help: 'Leave empty to use an image Serebro builds with the agent installed. An image of your own must have the agent on its PATH.'
};

/** Build only when the image is not there yet. */
export const buildStep = (tool: string, image: string, dockerfilePath: string) => ({
	title: 'Build the image (first time only)',
	command: `${tool} image inspect ${q(image)} >/dev/null 2>&1 || ${tool} build -t ${q(image)} - < ${q(dockerfilePath)}`
});
