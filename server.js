const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { google } = require('googleapis');
const axios = require('axios');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

// Google OAuth configuration
const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI || 'http://localhost:5000/auth/google-callback'
);

// Routes

// 1. Get Google OAuth URL
app.get('/auth/google-url', (req, res) => {
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/drive.file'],
    prompt: 'consent'
  });
  
  res.json({ authUrl });
});

// 2. Google OAuth Callback
app.post('/auth/google-callback', async (req, res) => {
  const { code } = req.body;
  
  if (!code) {
    return res.status(400).json({ error: 'Authorization code required' });
  }
  
  try {
    const { tokens } = await oauth2Client.getToken(code);
    oauth2Client.setCredentials(tokens);
    
    // Get user info
    const oauth2 = google.oauth2('v2');
    const userInfo = await oauth2.userinfo.get({ auth: oauth2Client });
    
    res.json({
      success: true,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      email: userInfo.data.email,
      expiresIn: tokens.expiry_date
    });
  } catch (error) {
    console.error('OAuth error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 3. Upload backup to Google Drive
app.post('/backup/upload', async (req, res) => {
  const { email, accessToken, backupData, fileName } = req.body;
  
  if (!accessToken || !backupData || !fileName) {
    return res.status(400).json({ error: 'Missing required fields' });
  }
  
  try {
    // Set credentials
    oauth2Client.setCredentials({ access_token: accessToken });
    
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    
    // Check if folder exists or create it
    const folderName = 'Billiards App Backups';
    let folderId;
    
    // Search for existing folder
    const folderRes = await drive.files.list({
      q: `name='${folderName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
      spaces: 'drive',
      fields: 'files(id)',
      pageSize: 1
    });
    
    if (folderRes.data.files.length > 0) {
      folderId = folderRes.data.files[0].id;
    } else {
      // Create folder
      const folderRes = await drive.files.create({
        resource: {
          name: folderName,
          mimeType: 'application/vnd.google-apps.folder'
        },
        fields: 'id'
      });
      folderId = folderRes.data.id;
    }
    
    // Check if file exists and update or create
    const fileRes = await drive.files.list({
      q: `name='${fileName}' and '${folderId}' in parents and trashed=false`,
      spaces: 'drive',
      fields: 'files(id)',
      pageSize: 1
    });
    
    const fileContent = JSON.stringify(backupData, null, 2);
    
    if (fileRes.data.files.length > 0) {
      // Update existing file
      const fileId = fileRes.data.files[0].id;
      await drive.files.update({
        fileId,
        media: {
          mimeType: 'application/json',
          body: fileContent
        }
      });
    } else {
      // Create new file
      await drive.files.create({
        resource: {
          name: fileName,
          parents: [folderId],
          mimeType: 'application/json'
        },
        media: {
          mimeType: 'application/json',
          body: fileContent
        }
      });
    }
    
    res.json({ success: true, message: 'Backup uploaded successfully' });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 4. Download backup from Google Drive
app.post('/backup/download', async (req, res) => {
  const { accessToken } = req.body;
  
  if (!accessToken) {
    return res.status(400).json({ error: 'Access token required' });
  }
  
  try {
    oauth2Client.setCredentials({ access_token: accessToken });
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    
    // Get latest backup file
    const fileRes = await drive.files.list({
      q: `name contains 'billiards-backup' and trashed=false`,
      spaces: 'drive',
      fields: 'files(id, name, modifiedTime)',
      pageSize: 1,
      orderBy: 'modifiedTime desc'
    });
    
    if (fileRes.data.files.length === 0) {
      return res.status(404).json({ error: 'No backup file found' });
    }
    
    const fileId = fileRes.data.files[0].id;
    
    // Download file
    const file = await drive.files.get({
      fileId,
      alt: 'media'
    }, { responseType: 'stream' });
    
    let data = '';
    file.data.on('data', chunk => {
      data += chunk;
    });
    
    file.data.on('end', () => {
      res.json({ success: true, backup: JSON.parse(data) });
    });
  } catch (error) {
    console.error('Download error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 5. Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', message: 'Backend is running' });
});

// Start server
app.listen(PORT, () => {
  console.log(`✓ Backend server running on http://localhost:${PORT}`);
  console.log(`✓ Google Drive auto-sync ready`);
});
