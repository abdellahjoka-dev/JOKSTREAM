import { mkdir, writeFile } from 'node:fs/promises';

const SITE = process.env.SITE_URL || 'https://jokstream-site.onrender.com';
const HOSTS = ['https://vidsrc.sh','https://vidsrc2.ru','https://vidsrc.ir'];
const FLIX = 'https://jokflix.abdonarjah.workers.dev';
const IMAGE = 'https://image.tmdb.org/t/p/';
const safe = (v='') => String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const slug = v => String(v||'title').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70) || 'title';
async function get(url){const r=await fetch(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(12000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json();}
async function provider(type,page){const route=type==='tv'?'tvshows':'movies';for(const host of HOSTS){try{const d=await get(host+'/'+route+'/latest/page-'+page+'.json');if(Array.isArray(d.result))return d.result;}catch{}}return [];}
async function detail(type,entry){
 const id=String(entry.imdb_id||entry.tmdb_id||'').trim();if(!id)return null;
 for(const host of HOSTS){try{
  const d=await get(host+'/info/'+type+'/'+encodeURIComponent(id)+'.json');
  if(d.status_code!==200||!d.embed_url)continue;
  const tmdb=String(d.tmdb_id||entry.tmdb_id||'');
  let meta={};if(tmdb){try{meta=await get(FLIX+'/api/'+type+'/'+encodeURIComponent(tmdb));}catch{}}
  const name=meta.title||meta.name||d.title||entry.title||'Untitled';
  return {type,id:String(d.imdb_id||entry.imdb_id||id),tmdb,name,description:meta.overview||('Discover '+name+' on JOKSTREAM.'),year:String(meta.release_date||meta.first_air_date||d.year||'').slice(0,4),image:meta.backdrop_path?IMAGE+'w1280'+meta.backdrop_path:(d.poster?(/^(https?:)?\/\//.test(d.poster)?d.poster:IMAGE+'w780'+d.poster):''),poster:meta.poster_path?IMAGE+'w500'+meta.poster_path:'',rating:Number(meta.vote_average||d.imdb_rating||0),seasons:Array.isArray(d.seasons)?d.seasons:[]};
 }catch{}}
 return null;
}
async function mapLimit(values,limit,fn){const out=[];let i=0;await Promise.all(Array.from({length:limit},async()=>{while(i<values.length){const n=i++;out[n]=await fn(values[n]);}}));return out;}
const all=[];
for(const type of ['movie','tv']){
 const raw=[...(await provider(type,1)),...(await provider(type,2))];
 const unique=[...new Map(raw.map(x=>[String(x.imdb_id||x.tmdb_id||''),x])).values()].filter(x=>x.imdb_id||x.tmdb_id).slice(0,30);
 const resolved=(await mapLimit(unique,5,x=>detail(type,x))).filter(Boolean);
 all.push(...resolved);
}
const records=all.map(x=>({...x,path:'/title/'+(x.type==='tv'?'series':'movie')+'/'+encodeURIComponent(x.id)+'/'+slug(x.name)+'/'}));
const shows=records.filter(x=>x.type==='tv'&&x.tmdb);
const episodes=[];
for(const show of shows){
 const seasons=show.seasons.filter(x=>Number(x.season_number??x.season??0)>0).sort((a,b)=>Number(b.season_number??b.season??0)-Number(a.season_number??a.season??0)).slice(0,3);
 for(const season of seasons){
  const seasonNo=Number(season.season_number??season.season);
  try{
   const d=await get(FLIX+'/api/tv/'+encodeURIComponent(show.tmdb)+'/season/'+seasonNo);
   const eps=(d.episodes||[]).filter(ep=>Number(ep.episode_number)>0).sort((a,b)=>String(b.air_date||'').localeCompare(String(a.air_date||''))).slice(0,2);
   for(const ep of eps){const epNo=Number(ep.episode_number);episodes.push({type:'episode',id:show.id,parentId:show.id,parentName:show.name,season:seasonNo,episode:epNo,name:ep.name||('Episode '+epNo),description:ep.overview||show.description,year:String(ep.air_date||'').slice(0,4),image:ep.still_path?IMAGE+'w1280'+ep.still_path:(show.image||show.poster),air_date:ep.air_date||'',path:'/episode/'+encodeURIComponent(show.id)+'/s'+seasonNo+'/e'+epNo+'/'+slug(show.name+' '+(ep.name||'episode-'+epNo))+'/'});}
  }catch{}
 }
}
await mkdir('public',{recursive:true});
await writeFile('public/seo-catalog.json',JSON.stringify({generatedAt:new Date().toISOString(),items:records,episodes},null,2));
console.log('SEO catalogue prepared:',records.length,'titles and',episodes.length,'episodes');
