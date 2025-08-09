'use client';

import React, { useState, useEffect, useRef } from 'react';
import Webcam from 'react-webcam';
import * as bodyPix from '@tensorflow-models/body-pix';
import '@tensorflow/tfjs';
import { motion, AnimatePresence } from 'framer-motion';
import jsPDF from 'jspdf';
import axios from 'axios';

const videoConstraints = {
  facingMode: 'user',
  width: 320,
  height: 240,
};

function estimateSkinTone(imageData: ImageData): string {
  const data = imageData.data;
  let rSum = 0,
    gSum = 0,
    bSum = 0,
    count = 0;

  const width = imageData.width;
  const height = imageData.height;
  const startX = Math.floor(width / 2 - 25);
  const startY = Math.floor(height / 2 - 25);

  for (let y = startY; y < startY + 50; y++) {
    for (let x = startX; x < startX + 50; x++) {
      const i = (y * width + x) * 4;
      rSum += data[i];
      gSum += data[i + 1];
      bSum += data[i + 2];
      count++;
    }
  }
  const r = rSum / count;
  const g = gSum / count;
  const b = bSum / count;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;

  if (l > 180) return 'Light';
  if (l > 100) return 'Medium';
  return 'Dark';
}

function estimateBodyProportion(segmentation: bodyPix.SemanticPersonSegmentation): string {
  const bodyPixels = segmentation.data.reduce(
    (acc, val) => acc + (val === 1 ? 1 : 0),
    0
  );
  const totalPixels = segmentation.data.length;
  const ratio = bodyPixels / totalPixels;

  if (ratio < 0.1) return 'Slim';
  if (ratio < 0.18) return 'Average';
  if (ratio < 0.25) return 'Curvy';
  return 'Full Figure';
}

function getOutfitSuggestion(
  bodyType: string,
  skinTone: string,
  style: string,
  budget: string
) {
  const outfitMap: Record<string, Record<string, string>> = {
    Slim: {
      Light: 'Elegant beige trench coat with cream trousers.',
      Medium: 'Warm tan sweater with tailored khaki pants.',
      Dark: 'Rich chocolate blazer with light beige shirt.',
    },
    Average: {
      Light: 'Classic camel coat with white jeans.',
      Medium: 'Cozy rust sweater with dark denim.',
      Dark: 'Deep olive jacket with cream chinos.',
    },
    Curvy: {
      Light: 'Flowy caramel dress with gold accessories.',
      Medium: 'Textured mustard top with dark skirt.',
      Dark: 'Burnt orange blouse with black pants.',
    },
    'Full Figure': {
      Light: 'Structured taupe blazer with wide leg pants.',
      Medium: 'Bold burgundy dress with statement belt.',
      Dark: 'Velvet emerald jacket with black slacks.',
    },
  };

  const accessoriesMap: Record<string, string> = {
    Slim: 'Minimalist gold jewelry and leather watch.',
    Average: 'Chunky scarves and leather handbags.',
    Curvy: 'Statement earrings and elegant bracelets.',
    'Full Figure': 'Bold necklaces and chic handbags.',
  };

  const priceDesc =
    budget === 'Low' ? 'Affordable' : budget === 'Medium' ? 'Mid-range' : 'Luxury';

  return {
    outfit: `${priceDesc} style: ${outfitMap[bodyType][skinTone]}`,
    accessories: `${priceDesc} accessories: ${accessoriesMap[bodyType]}`,
  };
}

const fetchInspirationImages = async (
  style: string,
  skinTone: string
): Promise<string[]> => {
  try {
    const query = encodeURIComponent(`${style} fashion ${skinTone} skin`);
    // Use Unsplash API with your access key or fallback images
    const url = `https://api.unsplash.com/search/photos?query=${query}&per_page=4&client_id=YOUR_UNSPLASH_ACCESS_KEY`;

    const res = await axios.get(url);
    if (res.data.results && res.data.results.length > 0) {
      return res.data.results.map((img: any) => img.urls.small);
    }
    return [];
  } catch {
    // fallback images
    return [
      'https://images.unsplash.com/photo-1542068829-1115f7259450?auto=format&fit=crop&w=400&q=80',
      'https://images.unsplash.com/photo-1503342217505-b0a15ec3261c?auto=format&fit=crop&w=400&q=80',
      'https://images.unsplash.com/photo-1514996937319-344454492b37?auto=format&fit=crop&w=400&q=80',
      'https://images.unsplash.com/photo-1508214751196-bcfd4ca60f91?auto=format&fit=crop&w=400&q=80',
    ];
  }
};

export default function Home() {
  const webcamRef = useRef<Webcam>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [model, setModel] = useState<bodyPix.BodyPix | null>(null);
  const [loadingModel, setLoadingModel] = useState(true);

  const [photoTaken, setPhotoTaken] = useState(false);
  const [photoData, setPhotoData] = useState<string | null>(null);

  const [skinTone, setSkinTone] = useState<string | null>(null);
  const [bodyType, setBodyType] = useState<string | null>(null);

  const [style, setStyle] = useState('');
  const [budget, setBudget] = useState('');

  const [suggestions, setSuggestions] = useState<{
    outfit: string;
    accessories: string;
  } | null>(null);
  const [inspirationImages, setInspirationImages] = useState<string[]>([]);

  const [step, setStep] = useState(1);

  useEffect(() => {
    async function load() {
      setLoadingModel(true);
      const net = await bodyPix.load({
        architecture: 'MobileNetV1',
        outputStride: 16,
        multiplier: 0.5,
        quantBytes: 2,
      });
      setModel(net);
      setLoadingModel(false);
    }
    load();
  }, []);

  const capture = async () => {
    if (!webcamRef.current || !model) return;

    const video = webcamRef.current.video;
    if (!video) return;

    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const tone = estimateSkinTone(imgData);

    const segmentation = await model.segmentPerson(video, {
      flipHorizontal: false,
      internalResolution: 'low',
      segmentationThreshold: 0.7,
    });

    const bodyProp = estimateBodyProportion(segmentation);

    setPhotoData(canvas.toDataURL('image/jpeg'));
    setSkinTone(tone);
    setBodyType(bodyProp);
    setPhotoTaken(true);
    setStep(2);
  };

  const handleSurveySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!style || !budget) {
      alert('Please select style preferences and budget.');
      return;
    }
    if (!skinTone || !bodyType) {
      alert('Missing analysis data.');
      return;
    }
    const results = getOutfitSuggestion(bodyType, skinTone, style, budget);
    setSuggestions(results);

    const images = await fetchInspirationImages(style, skinTone);
    setInspirationImages(images);

    setStep(3);
  };

  const generatePDF = () => {
    if (!suggestions) return;
    const doc = new jsPDF();

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(20);
    doc.text('AI Outfit Recommendation Report', 15, 20);

    doc.setFontSize(14);
    doc.text(`Body Type: ${bodyType}`, 15, 40);
    doc.text(`Skin Tone: ${skinTone}`, 15, 50);
    doc.text(`Style Preference: ${style}`, 15, 60);
    doc.text(`Budget: ${budget}`, 15, 70);

    doc.setFontSize(16);
    doc.text('Outfit Suggestion:', 15, 90);
    doc.setFont('helvetica', 'normal');
    doc.text(suggestions.outfit, 15, 100);

    doc.setFont('helvetica', 'bold');
    doc.text('Accessory Suggestion:', 15, 120);
    doc.setFont('helvetica', 'normal');
    doc.text(suggestions.accessories, 15, 130);

    if (photoData) {
      doc.addImage(photoData, 'JPEG', 140, 30, 50, 50);
    }

    if (inspirationImages.length > 0) {
      inspirationImages.forEach((img, idx) => {
        if (idx > 2) return;
        doc.addImage(img, 'JPEG', 15 + idx * 60, 150, 50, 50);
      });
    }

    doc.save('outfit-recommendation.pdf');
  };

  return (
    <main className="min-h-screen bg-gradient-to-tr from-coffee-dark to-coffee-light flex justify-center items-center p-6 font-montserrat text-coffee-text">
      <motion.div
        className="bg-coffee-bg bg-opacity-20 rounded-2xl p-8 shadow-xl max-w-md w-full text-center select-none"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        transition={{ duration: 0.7 }}
      >
        <h1 className="font-playfair font-bold text-4xl mb-6 drop-shadow-lg">
          Luxury AI Outfit Recommender
        </h1>

        {loadingModel && <p>Loading AI model...</p>}

        <AnimatePresence mode="wait">
          {step === 1 && !loadingModel && (
            <motion.div
              key="step1"
              initial={{ opacity: 0, x: -40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 40 }}
              transition={{ duration: 0.6 }}
            >
              <Webcam
                audio={false}
                ref={webcamRef}
                screenshotFormat="image/jpeg"
                width={320}
                height={240}
                videoConstraints={videoConstraints}
                className="rounded-xl shadow-lg mx-auto mb-4"
              />
              <button
                onClick={capture}
                className="bg-coffee-primary hover:bg-coffee-primary-dark text-coffee-bg font-semibold py-3 px-6 rounded-lg shadow-md transition"
              >
                Capture Photo
              </button>
            </motion.div>
          )}

          {step === 2 && (
            <motion.form
              key="step2"
              className="flex flex-col gap-6 text-left"
              onSubmit={handleSurveySubmit}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.5 }}
            >
              <p>
                <b>Detected Body Type:</b> {bodyType}
              </p>
              <p>
                <b>Detected Skin Tone:</b> {skinTone}
              </p>

              <label className="block">
                Select Your Style Preference:
                <select
                  value={style}
                  onChange={(e) => setStyle(e.target.value)}
                  required
                  className="w-full mt-2 p-2 rounded border border-coffee-primary"
                >
                  <option value="">--Choose style--</option>
                  <option value="Classic">Classic</option>
                  <option value="Bohemian">Bohemian</option>
                  <option value="Chic">Chic</option>
                  <option value="Sporty">Sporty</option>
                  <option value="Elegant">Elegant</option>
                </select>
              </label>

              <label className="block">
                Select Your Budget:
                <select
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  required
                  className="w-full mt-2 p-2 rounded border border-coffee-primary"
                >
                  <option value="">--Choose budget--</option>
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                </select>
              </label>

              <button
                type="submit"
                className="bg-coffee-primary hover:bg-coffee-primary-dark text-coffee-bg font-semibold py-3 px-6 rounded-lg shadow-md transition"
              >
                Get Recommendations
              </button>
            </motion.form>
          )}

          {step === 3 && suggestions && (
            <motion.div
              key="step3"
              className="space-y-4"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.6 }}
            >
              <h2 className="text-2xl font-playfair font-bold">
                Your Recommendations
              </h2>

              <div className="mx-auto w-[320px] h-[240px] rounded-lg overflow-hidden shadow-lg">
                <img
                  src={photoData ?? ''}
                  alt="Your captured"
                  className="object-cover w-full h-full"
                  loading="lazy"
                />
              </div>

              <div className="text-left text-coffee-text-light">
                <p>
                  <b>Outfit:</b> {suggestions.outfit}
                </p>
                <p>
                  <b>Accessories:</b> {suggestions.accessories}
                </p>
              </div>

              <div>
                <h3 className="text-xl font-semibold mb-2">Style Inspirations</h3>
                <div className="grid grid-cols-2 gap-2">
                  {inspirationImages.map((url, i) => (
                    <img
                      key={i}
                      src={url}
                      alt={`Inspiration ${i + 1}`}
                      className="rounded-md shadow-md"
                      loading="lazy"
                    />
                  ))}
                </div>
              </div>

              <button
                onClick={generatePDF}
                className="bg-coffee-primary hover:bg-coffee-primary-dark text-coffee-bg font-semibold py-3 px-6 rounded-lg shadow-md transition"
              >
                Download PDF Report
              </button>

              <button
                onClick={() => {
                  setStep(1);
                  setSuggestions(null);
                  setPhotoTaken(false);
                  setPhotoData(null);
                  setSkinTone(null);
                  setBodyType(null);
                  setStyle('');
                  setBudget('');
                  setInspirationImages([]);
                }}
                className="bg-coffee-secondary hover:bg-coffee-secondary-dark text-coffee-bg font-semibold py-3 px-6 rounded-lg shadow-md transition mt-3"
              >
                Start Over
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <canvas ref={canvasRef} className="hidden" />
      </motion.div>
    </main>
  );
}
