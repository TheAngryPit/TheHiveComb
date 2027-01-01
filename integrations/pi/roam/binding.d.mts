export function scopedConnection(scope: () => {session:string,main:string}|undefined, api: {conversationId:unknown}): {url:string,token:string,hash:string}|undefined;
