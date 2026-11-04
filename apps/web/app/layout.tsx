import "./globals.css";
export const metadata={title:"CommonRoom",description:"A shared room for friends, family, memories, and plans.",manifest:"/manifest.webmanifest",icons:{icon:"/icons/icon-192.png",apple:"/icons/icon-192.png"}};
export default function Layout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
