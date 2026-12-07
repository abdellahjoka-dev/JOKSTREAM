import { mkdir, writeFile } from 'node:fs/promises';

const SITE = process.env.SITE_URL || 'https://vistora-eu9.pages.dev';
const VOD = 'https://jokstream-vod.watch-free.workers.dev';
const IMAGE = 'https://image.tmdb.org/t/p/';
const safe = (v='') => String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
function safeImage(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    const source = url.hostname === '172.110.220.61' ? 'a' : url.hostname === '23.227.147.172' ? 'b' : '';
    const imageFile = url.pathname.startsWith("/images/") ? url.pathname.slice(8) : "";
            const match = /^[A-Za-z0-9._-]{1,120}$/.test(imageFile) ? [null, imageFile] : null;
    if (source && match) return SITE + '/api/vod/image/' + source + '/' + match[1];
  } catch {}
  return value;
}
const slug = v => String(v||'title').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70) || 'title';
async function get(path) {
  const r = await fetch(VOD + path, {headers:{accept:'application/json'},signal:AbortSignal.timeout(15000)});
  if (!r.ok) throw new Error('VOD gateway HTTP '+r.status);
  return r.json();
}
async function mapLimit(values,limit,fn) {
  const out=[];let i=0;
  await Promise.all(Array.from({length:limit},async()=>{while(i<values.length){const n=i++;out[n]=await fn(values[n]);}}));
  return out;
}
const records=[],episodes=[];
for (const kind of ['movie','series']) {
  let page;
  try { page=await get('/api/catalog?type='+kind+'&page=1&limit=15'); }
  catch(e) { console.warn('VOD SEO catalogue unavailable:',e.message); continue; }
  if(!page.ready||!Array.isArray(page.items))continue;
  const details=await mapLimit(page.items,8,async row=>{
    try {
      const d=await get('/api/item/'+encodeURIComponent(row.id));
      const m=d.metadata||{};
      return {row,d,m};
    } catch { return null; }
  });
  for(const entry of details.filter(Boolean)) {
    const {row,d,m}=entry;
    const type=kind==='series'?'tv':'movie';
    const name=d.title||row.title||'Untitled';
    const image=safeImage(d.logo_url||m.cover||m.movie_image||'');
    const backdrop=safeImage(Array.isArray(m.backdrop_path)?m.backdrop_path[0]:(m.backdrop_path||''));
    const item={type,id:d.id||row.id,tmdb:'',name,description:m.plot||m.overview||('Discover '+name+' on VISTORA.'),year:String(m.releaseDate||m.release_date||m.year||'').slice(0,4),image:backdrop||image,poster:image,rating:Number(m.rating||0),seasons:[],path:'/title/'+(type==='tv'?'series':'movie')+'/'+encodeURIComponent(d.id||row.id)+'/'+slug(name)+'/'};
    if(type==='tv'&&d.episodesEndpoint) {
      try {
        const sd=await get(d.episodesEndpoint);
        item.seasons=(sd.seasons||[]).map(s=>({season_number:s.season_number,name:s.name}));
        const latest=[...(sd.seasons||[])].sort((a,b)=>Number(b.season_number)-Number(a.season_number))[0];
        const ep=latest?.episodes?.[0];
        if(ep)episodes.push({type:'episode',id:item.id,parentId:item.id,parentName:name,season:Number(latest.season_number),episode:Number(ep.episode_num),name:ep.title||'Episode '+ep.episode_num,description:ep.plot||item.description,year:'',image:safeImage(ep.image||image),air_date:'',path:'/episode/'+encodeURIComponent(item.id)+'/s'+latest.season_number+'/e'+ep.episode_num+'/'});
      } catch {}
    }
    records.push(item);
  }
}
await mkdir('public',{recursive:true});
await writeFile('public/seo-catalog.json',JSON.stringify({generatedAt:new Date().toISOString(),items:records,episodes},null,2));
console.log('VISTORA provider SEO catalogue prepared:',records.length,'titles and',episodes.length,'episodes');
