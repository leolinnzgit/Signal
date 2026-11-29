import React from "react";
import { createRoot } from "react-dom/client";
import BrowserArticleAudioPlayer from "../app/BrowserArticleAudioPlayer";
import ArticleAudioPlayer from "../app/ArticleAudioPlayer";

function ReaderFixture() {
  const [story, setStory] = React.useState(1);
  return <>
    <button onClick={() => setStory(story + 1)}>Next story</button>
    <ArticleAudioPlayer key={story} title={`Article ${story}`} source="Publisher"
      paragraphs={["The full opening paragraph.", "The last paragraph is included."]} autoPrepare />
  </>;
}

createRoot(document.getElementById("root")!).render(location.search === "?fallback" ? <ReaderFixture /> : <BrowserArticleAudioPlayer
  title="Clean energy news"
  source="Test publisher"
  paragraphs={["Researchers developed new storage for solar energy.", "Independent trials will measure its cost."]}
  autoPrepare
/>);
