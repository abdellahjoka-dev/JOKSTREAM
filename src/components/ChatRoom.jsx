import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { ChevronDown, ChevronUp, Send, Users, MessageCircle } from 'lucide-react';
import './ChatRoom.css';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '';
const supabase = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const EMOJIS = ['😀','😂','😍','🔥','❤️','👏','⚽','🏆','🥅','🇪🇸','🇲🇦','🇫🇷','🇬🇧','🇺🇸','🇧🇷','🇦🇷','💛','💙'];

function getSessionId(){
  try{
    let id=sessionStorage.getItem('jokstream_chat_session');
    if(!id){id=crypto.randomUUID?.()||('s-'+Date.now()+'-'+Math.random().toString(36).slice(2));sessionStorage.setItem('jokstream_chat_session',id);}
    return id;
  }catch{return crypto.randomUUID?.()||('s-'+Date.now()+'-'+Math.random().toString(36).slice(2));}
}

export default function ChatRoom({roomKey,title,roomKind='channel'}){
  const [open,setOpen]=useState(true);
  const [nickname,setNickname]=useState(()=>{try{return localStorage.getItem('jokstream_chat_nickname')||'';}catch{return '';}});
  const [draft,setDraft]=useState('');
  const [messages,setMessages]=useState([]);
  const [viewers,setViewers]=useState(0);
  const [roomId,setRoomId]=useState(null);
  const [status,setStatus]=useState('Connecting…');
  const [error,setError]=useState('');
  const channelRef=useRef(null);
  const messagesRef=useRef(null);
  const sessionId=useMemo(getSessionId,[]);
  const nicknameReady=nickname.trim().length>=2;

  useEffect(()=>{
    if(!supabase||!roomKey)return;
    let cancelled=false;
    let channel=null;
    const connect=async()=>{
      setStatus('Connecting…');setError('');
      const {data:rid,error:roomError}=await supabase.rpc('ensure_chat_room',{
        p_room_key:roomKey.toLowerCase(),p_title:title||'Live chat',p_room_kind:roomKind
      });
      if(roomError)throw roomError;
      if(cancelled)return;
      setRoomId(rid);
      const {data:initial,error:loadError}=await supabase.from('chat_messages')
        .select('id,room_id,session_id,nickname,body,created_at')
        .eq('room_id',rid).order('id',{ascending:false}).limit(60);
      if(loadError)throw loadError;
      if(cancelled)return;
      setMessages((initial||[]).reverse());
      channel=supabase.channel('jokchat:'+roomKey,{config:{presence:{key:sessionId}}});
      channelRef.current=channel;
      channel.on('postgres_changes',{
        event:'INSERT',schema:'public',table:'chat_messages',filter:'room_id=eq.'+rid
      },payload=>{
        setMessages(prev=>prev.some(x=>String(x.id)===String(payload.new.id))?prev:[...prev,payload.new].slice(-80));
      });
      const updateViewers=()=>setViewers(Object.keys(channel.presenceState()).length);
      channel.on('presence',{event:'sync'},updateViewers);
      channel.on('presence',{event:'join'},updateViewers);
      channel.on('presence',{event:'leave'},updateViewers);
      channel.subscribe(async state=>{
        if(cancelled)return;
        if(state==='SUBSCRIBED'){
          setStatus('Connected');
          await channel.track({nickname:nickname.trim()||'Guest',joined_at:new Date().toISOString()});
          updateViewers();
        }else if(state==='CHANNEL_ERROR'||state==='TIMED_OUT'){
          setStatus('Reconnecting…');
        }
      });
    };
    connect().catch(err=>{if(!cancelled){setStatus('Unavailable');setError(err?.message||'Could not connect to chat.');}});
    return()=>{
      cancelled=true;
      channelRef.current=null;
      if(channel)supabase.removeChannel(channel);
    };
  },[roomKey,title,roomKind,sessionId]);

  useEffect(()=>{
    if(channelRef.current&&status==='Connected'){
      channelRef.current.track({nickname:nickname.trim()||'Guest',joined_at:new Date().toISOString()});
    }
  },[nickname,status]);
  useEffect(()=>{
    const node=messagesRef.current;
    if(node)node.scrollTop=node.scrollHeight;
  },[messages]);

  const saveNickname=value=>{
    const clean=value.trim().slice(0,24);
    setNickname(clean);
    try{localStorage.setItem('jokstream_chat_nickname',clean);}catch{}
  };
  const send=async()=>{
    const body=draft.trim();
    if(!supabase||!roomId||!nicknameReady||!body||body.length>400)return;
    setError('');
    const {data,error:sendError}=await supabase.from('chat_messages')
      .insert({room_id:roomId,session_id:sessionId,nickname:nickname.trim(),body})
      .select('id,room_id,session_id,nickname,body,created_at').single();
    if(sendError){setError(sendError.message||'Message could not be sent.');return;}
    setMessages(prev=>prev.some(x=>String(x.id)===String(data.id))?prev:[...prev,data].slice(-80));
    setDraft('');
  };
  const addEmoji=emoji=>setDraft(value=>(value?value+' ':'')+emoji);
  const timeLabel=value=>new Date(value).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});

  return <section className={'jok-chat '+(open?'is-open':'is-closed')}>
    <button className="jok-chat-toggle" onClick={()=>setOpen(value=>!value)} aria-expanded={open}>
      <span className="jok-chat-title"><MessageCircle size={17}/> LIVE CHAT <small>{title||'Room'}</small></span>
      <span className="jok-chat-toggle-right"><span className="jok-chat-viewers"><Users size={14}/>{viewers} watching</span>{open?<ChevronUp size={18}/>:<ChevronDown size={18}/>}</span>
    </button>
    {open&&<div className="jok-chat-body">
      <div className="jok-chat-toolbar"><span className={status==='Connected'?'online':''}><i/> {status}</span><span>Nickname only · Be respectful</span></div>
      {!supabase&&<p className="jok-chat-error">Chat connection settings are not configured yet.</p>}
      {!nicknameReady&&<form className="jok-chat-nickname" onSubmit={e=>{e.preventDefault();saveNickname(e.currentTarget.elements.nickname.value);}}><label>Choose your nickname to join</label><div><input name="nickname" maxLength="24" minLength="2" placeholder="Your nickname" required/><button type="submit">Join chat</button></div></form>}
      <div className="jok-chat-messages" ref={messagesRef}>
        {messages.length===0?<div className="jok-chat-empty"><MessageCircle size={24}/><strong>Start the conversation</strong><span>Say hello to everyone watching</span></div>:messages.map(message=><article className="jok-chat-message" key={message.id}><div><strong>{message.nickname}</strong><time>{timeLabel(message.created_at)}</time></div><p>{message.body}</p></article>)}
      </div>
      {nicknameReady&&<div className="jok-chat-compose">
        <div className="jok-chat-emoji-row">{EMOJIS.map(emoji=><button type="button" key={emoji} onClick={()=>addEmoji(emoji)} aria-label={'Add '+emoji}>{emoji}</button>)}</div>
        <div className="jok-chat-send-row"><input value={draft} maxLength="400" onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}}} placeholder="Write a message…"/><button type="button" onClick={send} disabled={!draft.trim()||status!=='Connected'} aria-label="Send message"><Send size={17}/></button></div>
        <button className="jok-chat-change-name" type="button" onClick={()=>saveNickname('')}>Change nickname</button>
      </div>}
      {error&&<p className="jok-chat-error">{error}</p>}
    </div>}
  </section>;
}
