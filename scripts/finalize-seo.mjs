import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
const SITE=process.env.SITE_URL||'https://jokstream-site.onrender.com';
const data=JSON.parse(await readFile('dist/seo-catalog.json','utf8').catch(()=>'{"items":[]}'));
const base=await readFile('dist/index.html','utf8');
const esc=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const urls=[{loc:SITE+'/',priority:'1.0',freq:'daily'}];
for(const item of [...(data.items||[]),...(data.episodes||[])]){
 const canonical=SITE+item.path;
 const isEpisode=item.type==='episode';
 const displayName=isEpisode?item.parentName+' — '+item.name:item.name;
 const title=esc(displayName+' ('+(item.year||'')+') — Watch on JOKSTREAM');
 const desc=esc((item.description||'Discover this title on JOKSTREAM.').slice(0,280));
 const image=esc(item.image||item.poster||'');
 const type=isEpisode?'TVEpisode':item.type==='tv'?'TVSeries':'Movie';
 const schema={'@context':'https://schema.org','@type':type,'name':displayName,'description':item.description,'image':image||undefined,'datePublished':item.air_date||item.year||undefined,'url':canonical,'inLanguage':'en',...(isEpisode?{episodeNumber:item.episode,partOfSeason:{'@type':'TVSeason',seasonNumber:item.season},partOfSeries:{'@type':'TVSeries',name:item.parentName}}:{})};
 const staticBody='<main id="seo-static-content" style="max-width:900px;margin:48px auto;padding:24px;color:#f5f2e9;background:#080909;font-family:Arial,sans-serif"><p style="color:#e7bd58">JOKSTREAM · '+(isEpisode?'NEW EPISODE':item.type==='tv'?'SERIES':'MOVIE')+'</p><h1>'+esc(displayName)+'</h1><p>'+desc+'</p><p>'+(isEpisode?'Season '+item.season+' · Episode '+item.episode+' · '+esc(item.air_date||''):(item.year?'Release year: '+esc(item.year)+' · ':'')+'Available catalogue title on JOKSTREAM.')+'</p><p><a href="'+canonical+'" style="color:#e7bd58">Open on JOKSTREAM</a></p></main>';
 let html=base.replace('<head>','<head><base href="/" />')
 .replace(/<title>[\s\S]*?<\/title>/,'<title>'+title+'</title>')
 .replace(/<meta name="description"[^>]*>/,'<meta name="description" content="'+desc+'" />')
 .replace(/<link rel="canonical"[^>]*>/,'<link rel="canonical" href="'+canonical+'" />')
 .replace(/<meta property="og:title"[^>]*>/,'<meta property="og:title" content="'+title+'" />')
 .replace(/<meta property="og:description"[^>]*>/,'<meta property="og:description" content="'+desc+'" />')
 .replace(/<meta property="og:url"[^>]*>/,'<meta property="og:url" content="'+canonical+'" />')
 .replace(/<meta property="og:type"[^>]*>/,'<meta property="og:type" content="video.other" />')
 .replace(/<meta name="twitter:title"[^>]*>/,'<meta name="twitter:title" content="'+title+'" />')
 .replace(/<meta name="twitter:description"[^>]*>/,'<meta name="twitter:description" content="'+desc+'" />')
 .replace('</head>','<meta property="og:image" content="'+image+'" /><script type="application/ld+json">'+JSON.stringify(schema)+'</script></head>')
 .replace('<div id="root"></div>',staticBody+'<div id="root"></div>');
 const file=join('dist',item.path.replace(/^\//,''),'index.html');
 await mkdir(dirname(file),{recursive:true});await writeFile(file,html);
 urls.push({loc:canonical,priority:item.type==='movie'?'0.8':'0.8',freq:'weekly'});
}
const sitemap='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+urls.map(u=>'  <url><loc>'+esc(u.loc)+'</loc><changefreq>'+u.freq+'</changefreq><priority>'+u.priority+'</priority></url>').join('\n')+'\n</urlset>\n';
await writeFile('dist/sitemap.xml',sitemap);
console.log('SEO pages generated:',urls.length-1,'sitemap URLs:',urls.length);
