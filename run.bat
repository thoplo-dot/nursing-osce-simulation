@echo off
echo ================================================
echo   NurseSim OSCE - Nursing Simulation System
echo ================================================
echo.
echo Installing dependencies...
pip install -r requirements.txt
echo.
echo Starting server...
echo Open http://localhost:5000 in your browser
echo.
python app.py
pause
