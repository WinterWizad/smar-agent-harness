import { Directory, File, Paths } from 'expo-file-system';
import type { Agent, WorkspaceFile } from '../types';
import { agentFolder, GENERAL_AGENT_ID } from './actions';
import { uid } from './id';

/** A picked attachment as it arrives from the image picker / photo store. */
export interface PickedPhoto {
  id: string;
  uri?: string;
  name?: string;
  type?: string;
  size?: number;
}

function extensionFor(photo: PickedPhoto): string {
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(photo.name ?? '')?.[1];
  if (fromName) return fromName.toLowerCase();
  const mime = (photo.type ?? '').toLowerCase();
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('heic')) return 'heic';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

/**
 * Copies a photo picked in chat into the agent's workspace as a binary entry,
 * so it outlives the turn: the agent can look at it later with
 * view_workspace_image and it shows up in the Workspace tab. Bytes go to
 * expo-file-system; only metadata enters app state (see photoStore.ts for why).
 *
 * Returns the entry, or null when there is nothing to file (no stored URI).
 * The caller decides whether/where to add it to state - the path is stable per
 * attachment id, so re-sending cannot create duplicates.
 */
export async function filePhotoIntoWorkspace(
  agent: Agent,
  photo: PickedPhoto,
): Promise<WorkspaceFile | null> {
  if (!photo.uri) return null;
  try {
    const source = new File(photo.uri);
    if (!source.exists) return null;
    const folder = agentFolder(agent);
    const dir = new Directory(Paths.document, 'workspace', folder, 'photos');
    if (!dir.exists) dir.create({ intermediates: true });
    const safeId = photo.id.replace(/[^a-z0-9-]/gi, '-').toLowerCase();
    const name = `photo-${safeId}.${extensionFor(photo)}`;
    const target = new File(dir, name);
    if (!target.exists) await source.copy(target);
    const path = `${folder}/photos/${name}`;
    return {
      id: uid('file'),
      name,
      path,
      mime: photo.type ?? 'image/jpeg',
      uri: target.uri,
      size: photo.size,
      binary: true,
      owner: agent.name,
      agent: agent.id === GENERAL_AGENT_ID ? null : agent.id,
      cover: 'person',
      rows: [],
      notes: `Photo sent in chat on ${new Date().toLocaleDateString()}.`,
      updatedAt: Date.now(),
    };
  } catch {
    // A photo that cannot be materialised must never block sending the message.
    return null;
  }
}
