import express from 'express';
import multer from 'multer';
// @ts-ignore
import {
    GoogleGenAI,
    createUserContent,
    createPartFromUri,
} from '@google/genai';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const port = 3001;

// Configure multer for file uploads
const upload = multer({ dest: 'uploads/' });

// Initialize Gemini AI with new SDK
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY as string });

// Store uploaded file info for Q&A
let uploadedFile: { name: string; uri: string; mimeType: string } | null = null;
let uploadedFileName = '';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));


// Helper function to get mime type
function getMimeType(filename: string): string {
    const ext = path.extname(filename).toLowerCase();
    const mimeTypes: { [key: string]: string } = {
        '.txt': 'text/plain',
        '.pdf': 'application/pdf',
        '.json': 'application/json',
        '.csv': 'text/csv',
        '.md': 'text/markdown',
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.ts': 'text/typescript',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.mp4': 'video/mp4',
        '.webm': 'video/webm',
    };
    return mimeTypes[ext] || 'application/octet-stream';
}

// File upload endpoint - uploads to Gemini Files API
app.post('/upload', upload.single('file'), async (req: any, res: any) => {
    try {
        if (!req.file) {
            return res.json({ success: false, error: 'No file uploaded' });
        }

        const filePath = req.file.path;
        uploadedFileName = req.file.originalname;
        const mimeType = getMimeType(uploadedFileName);

        // Upload file to Gemini using the new SDK
        const geminiFile = await ai.files.upload({
            file: filePath,
            config: { mimeType: mimeType },
        });

        // Store file info for later use
        uploadedFile = {
            name: geminiFile.name!,
            uri: geminiFile.uri!,
            mimeType: geminiFile.mimeType!,
        };

        // Clean up local file
        fs.unlinkSync(filePath);

        console.log('File uploaded to Gemini:', uploadedFile);

        res.json({
            success: true,
            fileName: uploadedFileName,
            geminiFileName: uploadedFile.name
        });
    } catch (error: any) {
        console.error('Upload error:', error);
        res.json({ success: false, error: error.message });
    }
});

// Question answering endpoint
app.post('/ask', async (req: any, res: any) => {
    try {
        const { question } = req.body;

        if (!uploadedFile) {
            return res.json({ success: false, error: 'Please upload a file first' });
        }
        if (!question) {
            return res.json({ success: false, error: 'Please provide a question' });
        }

        // Fetch the file to ensure it's ready
        const fetchedFile = await ai.files.get({ name: uploadedFile.name });
        console.log('Fetched file status:', fetchedFile.state);

        // Generate content using the uploaded file with JSON response format
        const response = await ai.models.generateContent({
            model: "gemini-2.5-flash-lite",
            contents: createUserContent([
                createPartFromUri(uploadedFile.uri, uploadedFile.mimeType),
                `You are a document analysis assistant. Analyze the uploaded file "${uploadedFileName}" and answer the question.

            IMPORTANT: You MUST respond ONLY with a valid JSON object in this exact format (no markdown, no extra text):
            {
            "answer": "Your clear and detailed answer here",
            "sources": [
                {
                "location": "Page 1, Section: Introduction",
                "quote": "Exact quote from the document"
                }
            ],
            "confidence": "high/medium/low",
            "found_in_file": true
            }

            Rules:
            - "answer": Provide a clear, concise answer
            - "sources": Array of objects with location and quote (can be empty if not applicable)
            - "confidence": How confident you are (high/medium/low)
            - "found_in_file": true if answer is from file, false if not found

            USER QUESTION: ${question}

            Respond ONLY with the JSON object, nothing else.`,
                        ]),
                    });

        const rawAnswer = response.text;

        // Try to parse JSON response
        try {
            // Clean up the response - remove markdown code blocks if present
            let cleanedResponse = rawAnswer
                .replace(/```json\n?/g, '')
                .replace(/```\n?/g, '')
                .trim();

            const parsedResponse = JSON.parse(cleanedResponse);

            res.json({
                success: true,
                data: {
                    answer: parsedResponse.answer || '',
                    sources: parsedResponse.sources || [],
                    confidence: parsedResponse.confidence || 'medium',
                    foundInFile: parsedResponse.found_in_file !== false,
                    fileName: uploadedFileName
                }
            });
        } catch (parseError) {
            // If JSON parsing fails, return raw answer in structured format
            res.json({
                success: true,
                data: {
                    answer: rawAnswer,
                    sources: [],
                    confidence: 'medium',
                    foundInFile: true,
                    fileName: uploadedFileName
                }
            });
        }
    } catch (error: any) {
        console.error('Gemini API Error:', error);
        res.json({ success: false, error: error.message });
    }
});

// Create uploads directory
if (!fs.existsSync('uploads')) {
    fs.mkdirSync('uploads');
}

app.listen(port, () => {
    console.log(`🚀 Server running on http://localhost:${port}`);
});
