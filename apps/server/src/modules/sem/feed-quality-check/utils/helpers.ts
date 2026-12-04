// apps/server/src/modules/sem/feed-quality-check/utils/helpers.ts

export function escapeRegExp(string: string): string {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  
  export function tokenBoundaryRegex(token: string): RegExp {
    return new RegExp(`(^|\\s)${token}(\\s|$)`, 'i');
  }
  
  export function sizeWordBoundaryRegex(token: string): RegExp {
    return new RegExp(`\\b${token}\\b(?!-)`, 'i');
  }
  
  export function getMatches(regex: RegExp, text: string): RegExpExecArray[] {
    const matches: RegExpExecArray[] = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
      matches.push(match);
    }
    return matches;
  }