window.webkit={messageHandlers:{status:{postMessage(msg){
  if(msg.startsWith('error:'))console.error(msg);
  if(msg.startsWith('fps '))window.catHost?.send('fps',msg);
  if(msg.startsWith('play '))parent.postMessage({status:{...JSON.parse(msg.slice(5)),id:CatClips.names.indexOf(JSON.parse(msg.slice(5)).action)}},'*');
}}}};
