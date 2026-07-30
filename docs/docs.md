Qdrant -> for embeded vector db 
    (Videos, images, and screenshots live in S3/MinIO; Qdrant holds embeddings plus a pointer, a content hash, and metadata.)
for video transcribing use
    - yt-dlp + transcribe-anything(whisper) -> trnascribe audio with timestamps
    - Gemini Embedding 2 -> transcribe images, video into vetcor

i want a "Connector" section, where user would be able to open/sync his existing saved content as:
    Notion Pages/obsidian pages
    Pinterest Galaries
    Social media albums: Instagram/tiktoks saved bookmarks, albums
    Youtube playlists, youtube videos
    Notes - (Google Notes, Apple Notes, personal chat in Telegram) but before embeding the info, it should go trought sensitivity_check if there is info that user dont wwawnt to save/embed 

    Optional:
        Add song recognision via existing 


TOP BAR:
    ideas, workspace, collections
ideas -> would,  later create a graph like view of most common embededd clusters and would allow user to add individual "idea" or add a new connector, 
workspace would open list of existing workspaces 
collecttion -> would open a list  of the existing collection where user can manage them
    collections may contain ideas and other collections


        

Dashboard view:
    Videos to have live trasncription window in place



here is my current page, help me design an item details page, it should be able to support a video(+have video, transcript shown to use), images(with summary), text(if not sesitive info, we would do a web search to see what user tried to save), website links, and markdown files,  on the right side i would see data, date was saved, desription so on + "add to workspace" button, later i would implement canvas style dashboard where user would be able to manipulate his saved "ideas" the search bar would be moved to the top (always accessable 
