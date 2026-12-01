import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
const SITE=process.env.SITE_URL||'https://jokstream-site.onrender.com';
const data=JSON.parse(await readFile('dist/seo-catalog.json','utf8').catch(()=>'{"items":[]}'));
const base=await readFile('dist/index.html','utf8');
const esc=s=>String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const urls=[{loc:SITE+'/',priority:'1.0',freq:'daily'}];

// Publish a crawlable brand description so search engines can understand what JOKSTREAM is.
const aboutPath='/about/';
const aboutUrl=SITE+aboutPath;
const aboutHtml=`<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="index,follow" />
<meta name="description" content="Learn about JOKSTREAM, an online entertainment destination for discovering movies, TV series, new episodes and live TV channels." />
<link rel="canonical" href="${aboutUrl}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="JOKSTREAM" />
<meta property="og:title" content="About JOKSTREAM — Movies, Series & Live TV" />
<meta property="og:description" content="JOKSTREAM brings movie discovery, television series, new episodes and live TV channels together in one easy-to-use entertainment destination." />
<title>About JOKSTREAM — Movies, Series & Live TV</title>
<script type="application/ld+json">${JSON.stringify({
  '@context':'https://schema.org',
  '@type':'AboutPage',
  name:'About JOKSTREAM',
  url:aboutUrl,
  description:'JOKSTREAM is an online entertainment destination for discovering movies, television series, new episodes and live TV channels.',
  inLanguage:'en',
  isPartOf:{'@type':'WebSite',name:'JOKSTREAM',url:SITE+'/'},
  mainEntity:{'@type':'Organization',name:'JOKSTREAM',alternateName:'JOK Stream',url:SITE+'/',description:'An online entertainment platform for discovering movies, television series, the latest episodes and live TV channels.'}
})}</script>
<style>body{margin:0;background:#080909;color:#f5f2e9;font:16px/1.7 Arial,sans-serif}main{max-width:850px;margin:8vh auto;padding:28px}h1,h2{color:#e7bd58}a{color:#e7bd58} .eyebrow{letter-spacing:.16em;color:#e7bd58;font-size:12px}</style>
</head>
<body><main><p class="eyebrow">ABOUT THE PLATFORM</p><h1>What is JOKSTREAM?</h1>
<p><strong>JOKSTREAM</strong> is an online entertainment destination designed to make it easier to discover movies, television series, the latest episodes and live TV channels in one place.</p>
<h2>Explore movies and TV series</h2><p>Browse a regularly refreshed catalogue of movies and series, discover popular titles, explore show details and find recent episodes. JOKSTREAM is designed to make entertainment discovery simple across mobile and desktop screens.</p>
<h2>Discover live TV</h2><p>Explore a broad selection of live television channels organized for convenient browsing, including news, sports and entertainment categories where available.</p>
<h2>A simple viewing experience</h2><p>JOKSTREAM focuses on straightforward navigation, quick discovery and a clean, dark interface. Visitors can explore the available catalogue and live channel listings without creating a user profile.</p>
<p>Content availability and playback depend on the relevant catalogue and streaming providers, and may vary by title, channel and location.</p>
<p><a href="/">Visit JOKSTREAM</a></p></main></body></html>`;
const aboutFile=join('dist','about','index.html');
await mkdir(dirname(aboutFile),{recursive:true});
await writeFile(aboutFile,aboutHtml);
urls.push({loc:aboutUrl,priority:'0.7',freq:'monthly'});

for(const item of [...(data.items||[]),...(data.episodes||[])]) {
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
 urls.push({loc:canonical,priority:'0.8',freq:'weekly'});
}
const sitemap='<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+urls.map(u=>'  <url><loc>'+esc(u.loc)+'</loc><changefreq>'+u.freq+'</changefreq><priority>'+u.priority+'</priority></url>').join('\n')+'\n</urlset>\n';
await writeFile('dist/sitemap.xml',sitemap);
console.log('SEO pages generated:',urls.length-2,'sitemap URLs:',urls.length);
