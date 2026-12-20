# Smart Inventory | Full-Stack Web Application

A smart household inventory management web application designed to simplify stock monitoring, expiry tracking, shopping list management, and purchase tracking.

🌐 **Live Demo:** https://smart-inventory.smartspacee.workers.dev/

---

## 📌 About the Project

Smart Inventory helps households manage their everyday products efficiently by providing a centralized platform to monitor available stock, track product expiry dates, organize shopping lists, and record spending.

The application integrates barcode scanning and OCR-based invoice processing to reduce manual data entry and make inventory management easier.

## ✨ Key Features

### 📊 Dashboard
- Overview of household inventory.
- Stock and expiry insights.
- Spending summaries.
- Inventory statistics.

### 📦 Inventory Management
- Add, edit, and delete products.
- Manage product quantities and units.
- Organize products by category.
- Barcode scanning for product identification.
- Automatic product information lookup.

### ⏳ Expiry Tracker
- Track expired products.
- Identify products nearing expiry.
- Monitor safe-to-use products.
- View expiry-related inventory information.

### 🛒 Smart Shopping List
- Automatically identify low-stock products.
- Add products manually.
- Manage required quantities.
- Track pending and purchased items.
- Add purchased products to inventory.

### 💰 Spending Management
- Record household purchases.
- Track product prices and quantities.
- Monitor purchase history.
- View spending summaries.

### 📷 OCR-Based Invoice Processing
- Scan invoices and receipts.
- Extract product information using OCR.
- Simplify purchase entry.

### 🔔 Notifications
- In-app expiry notifications.
- Unread notification indicators.

### ⚙️ Additional Features
- User authentication and account management.
- Password reset functionality.
- Light and dark themes.
- PDF backup and data restoration.

---

## 🛠️ Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React.js, TypeScript |
| Styling | Tailwind CSS |
| Backend | Python, FastAPI |
| Database | PostgreSQL (Neon) |
| Database ORM | SQLAlchemy |
| Barcode Scanning | ZXing |
| OCR Processing | Tesseract.js |
| API Communication | Axios |
| Frontend Deployment | Cloudflare |
| Backend Deployment | Render |

---

## 🏗️ Application Architecture

The application follows a full-stack architecture:

```text
             User
               |
               v
       React + TypeScript
          (Frontend)
               |
               v
          FastAPI
          (Backend)
               |
               v
       SQLAlchemy ORM
               |
               v
       PostgreSQL (Neon)
```

---

## 🚀 Live Application

Access Smart Inventory here:

**https://smart-inventory.smartspacee.workers.dev/**

The application can be accessed through a web browser on desktop and mobile devices.

---

## 💻 Local Development Setup

### Prerequisites

- Node.js and npm
- Python
- Git

### 1. Clone the Repository

```bash
git clone YOUR_GITHUB_REPOSITORY_URL
```

### 2. Navigate to the Project

```bash
cd Smart-Inventory-App
```

### 3. Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

### 4. Backend Setup

Open another terminal:

```bash
cd backend
```

Create and activate a Python virtual environment, install the project's dependencies using its requirements file, configure the required environment variables, and start the FastAPI server using the project's backend instructions.

---

## 🔐 Security

- Authentication-based access.
- Environment-based configuration for sensitive credentials.
- Database-backed application data.

Never commit API keys, passwords, database credentials, secret keys, or `.env` files to the public repository.

---

## 🎯 Project Objective

The objective of Smart Inventory is to make household inventory management more organized and efficient by combining stock monitoring, expiry tracking, shopping management, barcode scanning, OCR processing, and spending analysis in one application.

---

## 👩‍💻 Developer

**Safrin Fathima**

Full-Stack Web Development Project

---

## 📄 License

This project is developed as a personal portfolio project.
