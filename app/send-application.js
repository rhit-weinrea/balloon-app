
const API_URL = "https://windbornesystems.com/career_applications.json";

const applicationData = {
  career_application: {
    name: "Abby Weinreb",
    email: "career@abbyweinreb.com",
    role: "Junior Web Developer",
    notes: "Fullstack Software Engineer, forward leaning. I chose a music api (Tone.js) because I'm a musician and I thought it would be fun to map things like coordinates to notes (I'm sorry if this is a double send)",
    submission_url: "https://app.abby-weinreb.workers.dev/",
    portfolio_url: "https://abbyweinreb.com",
    resume_url: "https://drive.google.com/file/d/1hOeq28uasR0BHF_2bbgzpYBDe-DkPuny/view?usp=sharing"
  }
};

async function sendApplication() {
  try {
    console.log("Sending application to:", API_URL);
    console.log("Data being sent:", JSON.stringify(applicationData, null, 2));
    
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(applicationData)
    });

    console.log("Response status:", response.status);
    console.log("Response headers:", [...response.headers.entries()]);
    
    const responseText = await response.text();
    console.log("Raw response:", responseText);

    if (response.status === 200) {
      console.log("🎉 SUCCESS! Got 200 response - application submitted!");
      try {
        const result = JSON.parse(responseText);
        console.log("Parsed response:", result);
      } catch (parseError) {
        console.log("Response text:", responseText);
      }
    } else if (response.ok) {
      console.log(`✅ Success with status ${response.status}`);
      console.log("Response:", responseText);
    } else {
      console.error(`❌ Error: ${response.status} ${response.statusText}`);
      console.error("Error response:", responseText);
    }
  } catch (error) {
    console.error("❌ Network error:", error.message);
    console.error("Full error:", error);
  }
}

// Run the function
sendApplication();