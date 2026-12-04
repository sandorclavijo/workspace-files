import {
  File,
  FileArchive,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  HardDrive,
  Image,
  Music2,
} from 'lucide-react';
import { IMAGE_EXTENSIONS, type EntryKind } from '../../shared/types';

interface EntryIconProps {
  kind: EntryKind;
  extension?: string;
  size?: number;
}

export function EntryIcon({ kind, extension = '', size = 22 }: EntryIconProps) {
  if (kind === 'drive') return <HardDrive size={size} className="entry-icon drive" />;
  if (kind === 'folder' || kind === 'special') {
    return <Folder size={size} className="entry-icon folder" fill="currentColor" />;
  }

  const iconProps = { size, className: 'entry-icon file' };
  if (IMAGE_EXTENSIONS.includes(extension)) {
    return <Image {...iconProps} />;
  }
  if (['mp4', 'mkv', 'avi', 'mov', 'webm'].includes(extension)) return <Film {...iconProps} />;
  if (['mp3', 'wav', 'flac', 'm4a', 'ogg'].includes(extension)) return <Music2 {...iconProps} />;
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(extension)) return <FileArchive {...iconProps} />;
  if (['xls', 'xlsx', 'csv', 'ods'].includes(extension)) return <FileSpreadsheet {...iconProps} />;
  if (['txt', 'md', 'pdf', 'doc', 'docx', 'rtf'].includes(extension)) return <FileText {...iconProps} />;
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'py', 'cs', 'java', 'cpp', 'rs'].includes(extension)) {
    return <FileCode2 {...iconProps} />;
  }
  return <File {...iconProps} />;
}
