// RBWebsite/Connect.js
import React, { useRef, useEffect, useState } from "react";
import { API_BASE_URL } from "../../apiConfig";
import { useLocation } from "react-router-dom";

const links = [
  {
    title: "🍸 Ready Bartending Site",
    url: "/rb/home",
    primary: true,
    keyName: "site",
  },
  {
    title: "📋 Get a Quote",
    url: "/rb/event-staffing-packages",
    keyName: "quote",
  },
  {
    title: "🥂 Mix N Sip (Cocktail Class)",
    url: "/rb/mix-n-sip",
    keyName: "mix-n-sip",
  },
  {
    title: "🎨 Crafts & Cocktails",
    url: "/rb/crafts-cocktails",
    keyName: "crafts-cocktails",
  },
    {
    title: "📋 Cocktails Menu",
    url: "/rb/signature-cocktails",
    keyName: "menu",
  },
  {
    title: "🎓 Bartending Course",
    url: "/rb/how-to-be-a-bartender",
    keyName: "bartending-course",
  },
  {
    title: "📸 Instagram",
    url: "https://instagram.com/readybartending",
    keyName: "instagram",
  },  
  {
    title: "⭐ Leave A Review",
    url: "https://g.page/r/CWUc1F7ac1CFEBM/review",
    keyName: "instagram",
  },
    {
    title: "Tip Ready Bartending (company)",
    url: "https://cash.app/$readybartending",
    keyName: "cashapp",
  },
  {
    title: "📞 Call Us",
    url: "tel:+13059827850",
    keyName: "call",
  },
];

export default function RBConnectPage() {
  const apiUrl = API_BASE_URL;
  const [tipProfile,setTipProfile] = useState(null);
  const [zelleNotice,setZelleNotice] = useState('');

  const location=useLocation();
  const ref=new URLSearchParams(location.search).get("ref") || (location.pathname==="/rb/connect"?"truck":"direct");
  const scanEvent = useRef(null);
  useEffect(() => {
    if (scanEvent.current?.ref!==ref) scanEvent.current={ref,eventId:window.crypto?.randomUUID?.()};

    fetch(`${apiUrl}/api/track-connect-scan`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ref, eventId: scanEvent.current.eventId }),
    }).catch((err) => {
      console.error("Scan tracking failed:", err);
    });
  }, [apiUrl,ref]);

  useEffect(()=>{
    let current=true;
    setTipProfile(null);
    setZelleNotice('');
    // The public lookup is read-only; the original scan event remains separate.
    if(ref!=="truck"&&ref!=="direct"){
      fetch(`${apiUrl}/api/staff-tips/public?ref=${encodeURIComponent(ref)}`,{cache:"no-store"})
        .then(response=>response.ok?response.json():null)
        .then(data=>{if(current)setTipProfile(data?.tips||null);})
        .catch(()=>{if(current)setTipProfile(null);});
    }
    return()=>{current=false;};
  },[apiUrl,ref]);

  const trackClick = (buttonName) => {
    fetch(`${apiUrl}/api/track-connect-click`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ref,
        button_name: buttonName,
        eventId: window.crypto?.randomUUID?.(),
      }),
    }).catch((err) => {
      console.error("Click tracking failed:", err);
    });
  };

  const copyZelle=async(contact)=>{
    try{
      await navigator.clipboard.writeText(contact);
      setZelleNotice('Copied! Open Zelle in your banking app and paste the contact.');
      trackClick('staff_zelle_tip');
    }catch{
      setZelleNotice('Copy the contact shown above manually, then open Zelle in your banking app.');
    }
  };

  return (
    <div style={styles.container}>
      <div style={styles.card}>
        <img
          src="/ReadyBarSign.png"
          alt="Ready Bartending"
          style={styles.logo}
        />

        <h1 style={styles.title}>Stay Ready. Book Ready.</h1>
        <p style={styles.subtitle}>
          Bartending Services • Cocktail Classes • Events
        </p>

        {tipProfile?.ref===ref.toLowerCase() && <section style={{...styles.links,border:"1px solid #C59D5F",borderRadius:14,padding:14,marginBottom:18}} aria-label="Tip your bartender">
          <strong style={{color:"#C59D5F",fontSize:18}}>Tip your bartender · {tipProfile.ref}</strong>
          {tipProfile.cashApp && <a style={{...styles.link,background:"#C59D5F",color:"#000"}} href={tipProfile.cashApp.url}
            target="_blank" rel="noopener noreferrer" onClick={()=>trackClick("staff_cashapp_tip")}>Cash App · {tipProfile.cashApp.handle}</a>}
          {tipProfile.venmo && <a style={{...styles.link,background:"#C59D5F",color:"#000"}} href={tipProfile.venmo.url}
            target="_blank" rel="noopener noreferrer" onClick={()=>trackClick("staff_venmo_tip")}>Venmo · {tipProfile.venmo.handle}</a>}
          {tipProfile.zelle?.contact && <div style={{border:"1px solid #C59D5F",borderRadius:10,padding:12,color:"#fff",overflowWrap:"anywhere"}}>
            <strong>Zelle</strong>
            <p style={{margin:"8px 0",userSelect:"all"}}>{tipProfile.zelle.contact}</p>
            <button type="button" style={{...styles.link,background:"#C59D5F",color:"#000",border:0,width:"100%",cursor:"pointer"}} onClick={()=>copyZelle(tipProfile.zelle.contact)}>Copy Zelle contact</button>
            <small style={{display:"block",marginTop:8,color:"#bbb"}}>Open Zelle in your banking app and enter this contact to send your tip.</small>
            {zelleNotice&&<small role="status" style={{display:"block",marginTop:8,color:"#e5bf77"}}>{zelleNotice}</small>}
          </div>}
          <small style={{color:"#bbb"}}>Optional tip. Verify the recipient in your payment app before paying.</small>
        </section>}
        <div style={styles.links}>
          {links.map((link, i) => (
            <a
              key={i}
              href={link.url}
              onClick={() => trackClick(link.keyName)}
              style={{
                ...styles.link,
                ...(link.primary ? styles.primary : {}),
              }}
            >
              {link.title}
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

const styles = {
  container: {
    minHeight: "100vh",
    background: "linear-gradient(135deg, #000, #1a1a1a)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    padding: "20px",
  },
  card: {
    width: "100%",
    maxWidth: "420px",
    textAlign: "center",
  },
  logo: {
    width: "100%",
    maxWidth: "320px",
    height: "auto",
    display: "block",
    margin: "0 auto 20px auto",
    objectFit: "contain",
  },
  title: {
    color: "#fff",
    marginBottom: "10px",
  },
  subtitle: {
    color: "#aaa",
    marginBottom: "30px",
  },
  links: {
    display: "flex",
    flexDirection: "column",
    gap: "12px",
  },
  link: {
    padding: "14px",
    borderRadius: "10px",
    background: "#222",
    color: "#fff",
    textDecoration: "none",
    fontWeight: "bold",
  },
  primary: {
    background: "#C59D5F",
    color: "#000",
  },
};