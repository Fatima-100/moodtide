// One capped union, with hard filters applied before any source limit.
export const candidateSql = `WITH latest_ratings AS (
        SELECT DISTINCT ON (song_id) song_id, stars FROM ratings
        WHERE user_id=@u ORDER BY song_id, rated_at DESC, rating_id DESC
      ), eligible AS MATERIALIZED (
        SELECT s.song_id,s.artist_id,s.language,s.popularity,f.energy,ss.state_key
        FROM songs s LEFT JOIN song_features f USING(song_id) LEFT JOIN song_state ss USING(song_id)
        LEFT JOIN latest_ratings r USING(song_id)
        WHERE s.is_active AND s.content_type=@ct AND s.song_id <> ALL(@excluded::text[])
        AND (s.source='demo' OR NULLIF(trim(s.audio_url),'') IS NOT NULL OR (s.source IN ('audius','youtube') AND NULLIF(trim(s.external_id),'') IS NOT NULL))
        AND NOT EXISTS (SELECT 1 FROM user_dislikes d WHERE d.user_id=@u AND d.target_type='song'
          AND d.target_id=s.song_id AND d.expires_at>now())
        AND COALESCE(r.stars,3)>2
        AND (NOT @libOnly OR r.stars>=4
          OR EXISTS (SELECT 1 FROM playlist_songs ps JOIN playlists p USING(playlist_id) WHERE p.user_id=@u AND ps.song_id=s.song_id))
      ), shortlist AS (
        (SELECT song_id FROM eligible ORDER BY popularity DESC,song_id LIMIT 75)
        UNION (SELECT e.song_id FROM eligible e JOIN song_genres g USING(song_id) JOIN user_taste_profile t USING(genre_id)
          WHERE t.user_id=@u ORDER BY t.affinity_score DESC,e.popularity DESC,e.song_id LIMIT 40)
        UNION (SELECT e.song_id FROM eligible e JOIN user_artist_affinity a USING(artist_id) WHERE a.user_id=@u ORDER BY a.score DESC,e.song_id LIMIT 30)
        UNION (SELECT e.song_id FROM eligible e JOIN user_language_profile l USING(language) WHERE l.user_id=@u ORDER BY l.weight DESC,e.song_id LIMIT 30)
        UNION (SELECT song_id FROM eligible WHERE state_key=ANY(@states::text[]) ORDER BY popularity DESC,song_id LIMIT 30)
        UNION (SELECT song_id FROM eligible ORDER BY abs(energy-@target::numeric),song_id LIMIT 40)
        UNION (SELECT e.song_id FROM eligible e JOIN song_tags t USING(song_id) JOIN tag_mood_map m USING(tag)
          WHERE m.mood=@mood GROUP BY e.song_id ORDER BY SUM(t.weight*m.weight) DESC,e.song_id LIMIT 25)
        UNION (SELECT song_id FROM eligible ORDER BY md5(song_id || @u || CURRENT_DATE::text) LIMIT 20)
      )
      SELECT s.song_id, s.title, s.duration_sec, s.audio_url, s.source, s.external_id,
              s.region, s.content_type, s.popularity, s.artist_id,
              a.name AS artist_name, al.cover_url,
              f.energy, f.happiness, f.tempo, f.danceability, f.acousticness,
              gx.genre_id, gx.genre_name, ss.state_key
       FROM songs s
       JOIN artists a ON a.artist_id = s.artist_id
       LEFT JOIN albums al ON al.album_id = s.album_id
       LEFT JOIN song_features f ON f.song_id = s.song_id
       LEFT JOIN song_state ss ON ss.song_id = s.song_id
       LEFT JOIN LATERAL (
         SELECT g.genre_id, g.name AS genre_name
         FROM song_genres sg JOIN genres g ON g.genre_id = sg.genre_id
         WHERE sg.song_id = s.song_id ORDER BY g.genre_id LIMIT 1
       ) gx ON true
       JOIN shortlist shortlist_ids ON shortlist_ids.song_id=s.song_id
       ORDER BY s.popularity DESC,s.song_id LIMIT 290`;
